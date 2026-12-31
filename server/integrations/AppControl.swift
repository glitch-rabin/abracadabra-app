// Build from the project root with swiftc -O -parse-as-library -target
// "$(uname -m)-apple-macos14.0" server/integrations/AppControl.swift -o build/app-control
import AppKit
import ApplicationServices
import CryptoKit
import Carbon.HIToolbox
import Foundation
import Security

private enum Command: String {
    case focus, minimize, restore, zoom, zoomIn, zoomOut
}

// Pin an assignment to a single launch. No path, PID, window title, menu
// payload or document data is disclosed by the list operation.
private struct Target {
    let app: NSRunningApplication
    let id: String
    let name: String
    let instance: String

    init?(_ running: NSRunningApplication) {
        guard running.activationPolicy == .regular, running.isFinishedLaunching, !running.isTerminated,
              let bundle = running.bundleIdentifier, bundle != "ai.abracadabr.app",
              bundle.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$", options: .regularExpression) != nil,
              let path = running.bundleURL?.standardizedFileURL.path, let birth = running.launchDate,
              let title = running.localizedName, !title.isEmpty, running.processIdentifier > 0 else { return nil }
        let stamp = Int64((birth.timeIntervalSince1970 * 1000).rounded())
        let identity = [bundle, path, String(running.processIdentifier), String(stamp)].joined(separator: "\0")
        instance = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
        app = running
        id = bundle
        name = title
    }

    var stillRunning: Bool {
        guard !app.isTerminated, let running = NSRunningApplication(processIdentifier: app.processIdentifier)
        else { return false }
        return Target(running)?.instance == instance
    }

    var uniqueLaunch: Bool {
        let matches = NSRunningApplication.runningApplications(withBundleIdentifier:id).compactMap(Target.init)
        return stillRunning && matches.count == 1 && matches[0].instance == instance
    }
}

private enum Action {
    case minimize(AXUIElement, Bool)
    case press(AXUIElement)

    func perform() -> Bool {
        switch self {
        case let .minimize(window, flag):
            return AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString,
                                                flag ? kCFBooleanTrue : kCFBooleanFalse) == .success
        case let .press(element):
            return AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
        }
    }
}

// No global AX element or arbitrary selector. Every element must belong to this PID.
private struct Controls {
    let pid: pid_t
    let root: AXUIElement

    init(_ target: Target) {
        pid = target.app.processIdentifier
        root = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(root, 0.5)
    }

    private func belongs(_ element: AXUIElement) -> Bool {
        var owner: pid_t = 0
        return AXUIElementGetPid(element, &owner) == .success && owner == pid
    }

    private func value(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
        var result: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &result) == .success else { return nil }
        return result
    }

    private func text(_ element: AXUIElement, _ attribute: String) -> String? {
        value(element, attribute) as? String
    }

    private func child(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
        guard let v = value(element, attribute), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
        let item = v as! AXUIElement
        return belongs(item) ? item : nil
    }

    private func items(_ element: AXUIElement, _ attribute: String = kAXChildrenAttribute) -> [AXUIElement] {
        var result: CFArray?
        guard AXUIElementCopyAttributeValues(element, attribute as CFString, 0, 80, &result) == .success,
              let entries = result as? [AXUIElement] else { return [] }
        return entries.filter(belongs)
    }

    private func standard(_ window: AXUIElement) -> Bool {
        text(window, kAXRoleAttribute) == kAXWindowRole &&
        text(window, kAXSubroleAttribute) == kAXStandardWindowSubrole
    }

    private func canMinimize(_ window: AXUIElement) -> Bool {
        var available = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(window, kAXMinimizedAttribute as CFString, &available) == .success &&
            available.boolValue
    }

    private func menuActions() -> [Command:Action] {
        guard let bar = child(root, kAXMenuBarAttribute),
              let view = items(bar).first(where: {
                  text($0, kAXRoleAttribute) == kAXMenuBarItemRole && text($0, kAXTitleAttribute) == "View"
              }),
              let menu = items(view).first(where: { text($0, kAXRoleAttribute) == kAXMenuRole })
        else { return [:] }
        var result: [Command:Action] = [:]
        for item in items(menu) where text(item, kAXRoleAttribute) == kAXMenuItemRole {
            let command: Command
            switch text(item, kAXTitleAttribute) {
            case "Zoom In": command = .zoomIn
            case "Zoom Out": command = .zoomOut
            default: continue
            }
            if value(item, kAXEnabledAttribute) as? Bool == true { result[command] = .press(item) }
        }
        return result
    }

    func available() -> [Command:Action] {
        var result: [Command:Action] = [:]
        let main = child(root, kAXMainWindowAttribute) ?? child(root, kAXFocusedWindowAttribute)
        if let window = main, standard(window), value(window, kAXMinimizedAttribute) as? Bool == false {
            if canMinimize(window) { result[.minimize] = .minimize(window, true) }
            if let zoom = child(window, kAXZoomButtonAttribute),
               text(zoom, kAXRoleAttribute) == kAXButtonRole, value(zoom, kAXEnabledAttribute) as? Bool == true {
                result[.zoom] = .press(zoom)
            }
            result.merge(menuActions(), uniquingKeysWith: { first, _ in first })
        }
        if let window = items(root, kAXWindowsAttribute).first(where: {
            value($0, kAXMinimizedAttribute) as? Bool == true && standard($0) && canMinimize($0)
        }) {
            result[.restore] = .minimize(window, false)
        }
        return result
    }
}

#if !APP_CONTROL_TESTS
@main
#endif
private struct AppControl {
    private static func run(_ args: [String]) -> [String:Any] {
        let ok = ["ok": true]
        let invalid = ["error": "unsupported"]
        if args == ["permissions"] {
            guard let settings = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"),
                  NSWorkspace.shared.open(settings) else { return ["error":"settings"] }
            return ok
        }
        let listing = args.first == "list" && [1,3].contains(args.count)
        let inspect = args.first == "inspect" && args.count == 3
        let invoke = args.first == "invoke" && args.count == 4 && PublicCommand.validID(args[3])
        guard listing || inspect || invoke || (args.first == "perform" && args.count == 4 && Command(rawValue:args[3]) != nil)
        else { return invalid }
        let apps = NSWorkspace.shared.runningApplications.compactMap(Target.init)
        let candidates = args.count < 3 ? [] : apps.filter { $0.id == args[1] }
        let selected = candidates.count == 1 && candidates[0].instance == args[2] ? candidates[0] : nil
        // Never ask for trust on discovery or control. The one settings button
        // above only navigates to macOS's own Accessibility preferences.
        let authorized = AXIsProcessTrusted()
        if listing {
            var actions = [String]()
            if let target = selected, target.stillRunning, authorized {
                actions = Controls(target).available().keys.map { $0.rawValue }
            }
            return ["ok":true, "apps":apps.map { ["id":$0.id,"name":$0.name,"instance":$0.instance] },
                    "authorized":authorized, "actions":actions]
        }
        guard let target = selected, target.stillRunning else { return ["error":"changed"] }
        if inspect || invoke {
            guard authorized else { return ["error":"permission"] }
            return Controls(target).commands(for: target, invoke: invoke ? args[3] : nil)
        }
        guard let command = Command(rawValue:args[3]) else { return invalid }
        if command == .focus {
            guard target.app.activate(options: []) else { return ["error":"failed"] }
            return ok
        }
        guard authorized else { return ["error":"permission"] }
        guard let action = Controls(target).available()[command] else { return invalid }
        guard target.stillRunning else { return ["error":"changed"] }
        guard AXIsProcessTrusted() else { return ["error":"permission"] }
        guard action.perform() else { return ["error":"failed"] }
        return ok
    }

    static func main() {
        let result = run(Array(CommandLine.arguments.dropFirst()))
        if let data = try? JSONSerialization.data(withJSONObject: result) {
            FileHandle.standardOutput.write(data)
        }
    }
}

// Explicit vocabulary only. Even a normal menu or toolbar can contain file
// names, usernames, document content, script names or strings from a website.
// Unknown labels (including localized ones) stay in the app.
enum PublicCommand {
    private static let groups: Set<String> = [
        "File", "Edit", "View", "Insert", "Format", "Arrange", "Object", "Tools",
        "Image", "Layer", "Select", "Filter", "Modify", "Canvas", "Design", "Type",
        "Color", "Clip", "Sequence", "Timeline", "Playback", "Player", "Markers",
        "Audio", "Video", "Movie", "Render", "Animation", "Composition", "Effects",
        "Transform", "Camera", "Scene", "Mesh", "Layout", "Panels", "Display"
    ]
    private static let subgroups: Set<String> = [
        "Show", "Hide", "Tools", "Guides", "Snap", "Snap To", "Grid", "Playback",
        "Zoom", "Magnification", "Transform", "Rotate", "Image Rotation", "Arrange",
        "Align", "Distribute", "Preview", "Navigation", "Workspace", "Orientation"
    ]
    private static let actions: Set<String> = [
        "New", "New File", "New Window", "New Tab", "New Document", "New Project",
        "New Layer", "New Sequence", "Open", "Open File", "Import", "Export", "Save As",
        "Select All", "Deselect All", "Select None", "Deselect", "Duplicate", "Duplicate Layer",
        "Group", "Ungroup", "Bring Forward", "Send Backward", "Bring to Front", "Send to Back",
        "Rotate Left", "Rotate Right", "Flip Horizontal", "Flip Vertical", "Crop", "Resize",
        "Image Size", "Canvas Size", "Zoom In", "Zoom Out", "Actual Size", "Actual Pixels",
        "Fit", "Fit on Screen", "Fit to Window", "Zoom to Fit", "Zoom to Selection", "Fit Timeline",
        "Frame Selection", "Frame All", "Zoom to 100%", "100%", "50%", "200%", "Original Size",
        "Full Screen", "Enter Full Screen", "Exit Full Screen", "Enter Presentation Mode",
        "Play", "Pause", "Play/Pause", "Stop", "Loop", "Loop Playback", "Play Animation",
        "Next Frame", "Previous Frame", "Next Marker", "Previous Marker", "Add Marker",
        "Go to Beginning", "Go to End", "Skip Forward", "Skip Backward", "Rewind", "Fast Forward",
        "Render", "Render Image", "Render Animation", "View Render", "Preview", "Quick Look",
        "Back", "Forward", "Next", "Previous", "Refresh", "Search", "Find", "Find Next",
        "Find Previous", "Filter", "Sort", "Grid View", "List View", "Icon View", "Column View",
        "Gallery View", "Expand All", "Collapse All", "Move Tool", "Hand Tool", "Zoom Tool",
        "Selection Tool", "Crop Tool", "Brush Tool", "Text Tool", "Pen Tool", "Rectangle Tool"
    ]
    private static let panels: Set<String> = [
        "Inspector", "Sidebar", "Toolbar", "Status Bar", "Tab Bar", "Tools", "Navigator",
        "Timeline", "Preview", "Library", "Layers", "Properties", "Rulers", "Grid", "Guides",
        "Overlays", "Extras", "Controls", "Thumbnails", "Panels", "Transform Controls"
    ]

    static func group(_ text: String, top: Bool) -> Bool {
        (top ? groups : subgroups).contains(text)
    }

    private static let knownActions = Set(actions.union(panels).map { $0.lowercased() })
    private static let knownPanels = Set(panels.map { $0.lowercased() })

    static func action(_ text: String) -> Bool {
        guard !text.isEmpty, text.utf8.count <= 64 else { return false }
        let name = text.hasSuffix("…") ? String(text.dropLast()) :
            text.hasSuffix("...") ? String(text.dropLast(3)) : text
        let lower = name.lowercased()
        if knownActions.contains(lower) { return true }
        for prefix in ["show ", "hide ", "toggle "] where lower.hasPrefix(prefix) {
            return knownPanels.contains(String(lower.dropFirst(prefix.count)))
        }
        return false
    }

    static func validID(_ id: String) -> Bool {
        id.utf8.count == 64 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func digest(_ fields: [String]) -> String {
        let bytes = fields.joined(separator:"\0").utf8
        return SHA256.hash(data: Data(bytes)).map { String(format:"%02x", $0) }.joined()
    }
}

// A narrow read surface also permits deterministic in-memory tests without
// running any real applications or requesting Accessibility permission.
struct ElementInfo {
    let role: String
    var enabled: Bool?
    var subrole: String?
}
struct PublicTree<Node> {
    var window: () -> Node?
    var menuBar: () -> Node?
    var identity: (Node) -> String
    var info: (Node) -> ElementInfo?
    var children: (Node) -> [Node]?
    var label: (Node, Bool) -> String?
    var pressable: (Node) -> Bool
}
struct FoundCommand<Node> {
    let id: String
    let kind: String
    let label: String
    let path: [Int]
    let element: Node
    var summary: [String:String] { ["id":id, "label":label, "kind":kind] }
}

struct CommandScan<Node> {
    let tree: PublicTree<Node>
    let instance: String
    let window: Node
    let deadline: TimeInterval
    private var only: [Int]? = nil
    private(set) var truncated = false
    private var commands = [FoundCommand<Node>]()
    private var remaining = 0
    private var limit = 0
    private var until: TimeInterval = 0

    init(tree: PublicTree<Node>, instance: String, window: Node, deadline: TimeInterval) {
        self.tree = tree
        self.instance = instance
        self.window = window
        self.deadline = deadline
    }

    // AXChildren is read without opening menus. A submenu parent must never
    // be treated as a leaf if its child query failed or was truncated.
    private mutating func walk(_ root: Node, menu: Bool, path: [Int], stamp: String, names: [String]) {
        guard ProcessInfo.processInfo.systemUptime < until else { truncated = true; return }
        guard let items = tree.children(root) else { return }
        if items.count > 96 { truncated = true }
        for (index, node) in items.prefix(96).enumerated() {
            if let only, (path.count >= only.count || index != only[path.count]) { continue }
            guard remaining > 0, commands.count < limit, ProcessInfo.processInfo.systemUptime < until
            else { truncated = true; return }
            remaining -= 1
            guard let metadata = tree.info(node), metadata.enabled != false else { continue }
            let role = metadata.role
            let next = path + [index]
            let step = stamp + "/\(index):\(role):" + tree.identity(node)
            if menu {
                if role == kAXMenuRole && path.count % 2 == 1 {
                    walk(node, menu:true, path:next, stamp:step, names:names)
                    continue
                }
                guard path.count % 2 == 0,
                      role == (path.isEmpty ? kAXMenuBarItemRole : kAXMenuItemRole),
                      let title = tree.label(node, false) else { continue }
                let top = path.isEmpty
                if PublicCommand.group(title, top:top), names.count < 3 {
                    walk(node, menu:true, path:next, stamp:step, names:names + [title])
                }
                guard !top, metadata.enabled == true, PublicCommand.action(title),
                      tree.children(node)?.isEmpty == true else { continue }
                add(node, kind:"menu", name:(names + [title]).joined(separator:" › "), stamp:step, path:next)
            } else if role == kAXButtonRole {
                guard metadata.enabled == true, metadata.subrole == nil || ["AXUnknown","AXToolbarButton"].contains(metadata.subrole ?? ""),
                      let title = tree.label(node, true), PublicCommand.action(title) else { continue }
                add(node, kind:"button", name:title, stamp:step, path:next)
            } else if [kAXGroupRole, kAXToolbarRole, kAXSplitGroupRole, kAXScrollAreaRole, kAXTabGroupRole].contains(role) {
                if path.count < 7 { walk(node, menu:false, path:next, stamp:step, names:[]) }
                else { truncated = true }
            }
        }
    }

    private mutating func add(_ element: Node, kind: String, name: String, stamp: String, path: [Int]) {
        guard name.utf8.count <= 140, tree.pressable(element) else { return }
        let id = PublicCommand.digest(["control-v1", instance, tree.identity(window), kind, stamp, name])
        commands.append(FoundCommand(id:id, kind:kind, label:name, path:path, element:element))
    }

    // Bound both types independently so a large menu cannot starve the toolbar.
    // On invoke, re-read the exact path once more immediately before pressing.
    mutating func collect(recheck: FoundCommand<Node>? = nil) -> [FoundCommand<Node>] {
        only = recheck?.path
        if recheck?.kind != "button", let bar = tree.menuBar() {
            remaining = 420
            limit = 112
            until = min(deadline, ProcessInfo.processInfo.systemUptime + 1.6)
            walk(bar, menu:true, path:[], stamp:tree.identity(bar), names:[])
        }
        if recheck?.kind != "menu" {
            remaining = 300
            limit = min(159, commands.count + 80)
            until = deadline
            walk(window, menu:false, path:[], stamp:tree.identity(window), names:[])
        }
        // Two indistinguishable buttons must not become a guessing game.
        let groups = Dictionary(grouping:commands) { $0.kind + "|" + $0.label.lowercased() }
        return commands.filter { groups[$0.kind + "|" + $0.label.lowercased()]?.count == 1 }
    }
}

// A short fixed list of application defaults for editors with custom canvases.
// No text, key code, modifiers, script, path or coordinates come from a caller.
enum EditorShortcut {
    case blender, photoshop, unity, premiere, capcut

    init?(bundle: String) {
        switch bundle {
        case "org.blenderfoundation.blender": self = .blender
        case "com.adobe.Photoshop": self = .photoshop
        case "com.unity3d.UnityEditor5.x", "com.unity3d.UnityEditor": self = .unity
        case "com.adobe.AdobePremierePro", "com.adobe.PremierePro", "com.adobe.PremierePro.24",
             "com.adobe.PremierePro.25", "com.adobe.PremierePro.26": self = .premiere
        case "com.lemon.lvoverseas": self = .capcut
        default: return nil
        }
    }

    var binding: (label: String, code: Int, flags: CGEventFlags) {
        switch self {
        case .blender: return ("Menu Search · F3", kVK_F3, [])
        case .photoshop: return ("Fit on Screen · ⌘0", kVK_ANSI_0, .maskCommand)
        case .unity: return ("Show Scene · ⌘1", kVK_ANSI_1, .maskCommand)
        case .premiere: return ("Add Edit · ⌘K", kVK_ANSI_K, .maskCommand)
        case .capcut: return ("Split clip · ⌘B", kVK_ANSI_B, .maskCommand)
        }
    }

    static func permitsFocus(_ role: String, editable: Bool) -> Bool {
        !editable && [kAXWindowRole, kAXGroupRole, kAXScrollAreaRole, kAXSplitGroupRole,
                      "AXLayoutArea", "AXCanvas"].contains(role)
    }

    func descriptor(instance: String, window: String, focus: String) -> [String:String] {
        let id = PublicCommand.digest(["shortcut-v1", instance, window, focus, binding.label])
        return ["id":id, "label":binding.label, "kind":"shortcut"]
    }
}

private extension Controls {
    // Keep AX timeouts short on every handle. A root's timeout doesn't
    // necessarily apply to a child returned by a different AX request.
    func bounded(_ element: AXUIElement) -> Bool {
        belongs(element) && AXUIElementSetMessagingTimeout(element, 0.10) == .success
    }

    func currentWindow() -> AXUIElement? {
        guard bounded(root),
              let window = child(root,kAXFocusedWindowAttribute) ?? child(root,kAXMainWindowAttribute),
              bounded(window), standard(window),
              value(window,kAXMinimizedAttribute) as? Bool == false,
              value(window,kAXModalAttribute) as? Bool != true,
              (value(window,"AXSheets") as? [AXUIElement])?.isEmpty != false else { return nil }
        return window
    }

    func metadata(_ element: AXUIElement) -> ElementInfo? {
        guard bounded(element) else { return nil }
        let keys = [kAXRoleAttribute, kAXSubroleAttribute, kAXEnabledAttribute, "AXHidden"]
        var reply: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element,keys as CFArray,[],&reply) == .success,
              let fields = reply as? [Any], fields.count == keys.count, let role = fields[0] as? String,
              fields[3] as? Bool != true else { return nil }
        return ElementInfo(role:role, enabled:fields[2] as? Bool, subrole:fields[1] as? String)
    }

    func descendants(_ element: AXUIElement) -> [AXUIElement]? {
        var result: CFArray?
        switch AXUIElementCopyAttributeValues(element,kAXChildrenAttribute as CFString,0,97,&result) {
        case .success: return result as? [AXUIElement]
        case .noValue, .attributeUnsupported: return []
        case .illegalArgument:
            // AppKit returns illegalArgument for a range starting at zero
            // on some empty menus. Only accept an independently verified leaf.
            var count = 0
            guard AXUIElementGetAttributeValueCount(element, kAXChildrenAttribute as CFString, &count) == .success,
                  count == 0 else { return nil }
            return []
        default: return nil
        }
    }

    func tree() -> PublicTree<AXUIElement> {
        PublicTree(window:currentWindow, menuBar:{
            guard let bar = child(root,kAXMenuBarAttribute), bounded(bar),
                  text(bar,kAXRoleAttribute) == kAXMenuBarRole else { return nil }
            return bar
        }, identity:{ String(CFHash($0)) }, info:metadata, children:descendants, label:{ element, button in
            if let title = text(element,kAXTitleAttribute), !title.isEmpty { return title }
            return button ? text(element,kAXDescriptionAttribute) : nil
        }, pressable:{ element in
            var actions: CFArray?
            return AXUIElementCopyActionNames(element,&actions) == .success &&
                (actions as? [String])?.contains(kAXPressAction) == true
        })
    }

    // Check the running signed process, not a file found by name on disk.
    // The identifier interpolated here can only come from EditorShortcut.
    func signedEditor(_ target: Target) -> Bool {
        guard EditorShortcut(bundle:target.id) != nil else { return false }
        var code: SecCode?
        var requirement: SecRequirement?
        let attributes = [kSecGuestAttributePid as String: NSNumber(value:pid)] as CFDictionary
        let rule = "anchor apple generic and identifier \"\(target.id)\""
        return SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess &&
            SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess &&
            requirement != nil && code.map { SecCodeCheckValidity($0, [], requirement) } == errSecSuccess
    }

    func canvas(in window: AXUIElement) -> AXUIElement? {
        guard let element = child(root,kAXFocusedUIElementAttribute), let state = metadata(element),
              state.enabled != false,
              EditorShortcut.permitsFocus(state.role, editable:value(element,"AXEditable") as? Bool == true)
        else { return nil }
        if CFEqual(window,element) { return element }
        guard let owner = child(element,kAXWindowAttribute), CFEqual(owner,window) else { return nil }
        return element
    }

    func send(_ shortcut: EditorShortcut, to target: Target, window: AXUIElement,
              focus: AXUIElement, before deadline: TimeInterval) -> Bool {
        func unchanged() -> Bool {
            guard let current = currentWindow(), CFEqual(current,window),
                  let surface = canvas(in:current), CFEqual(surface,focus),
                  target.uniqueLaunch, AXIsProcessTrusted(), CGPreflightPostEventAccess(),
                  ProcessInfo.processInfo.systemUptime < deadline else { return false }
            return true
        }
        guard signedEditor(target), unchanged() else { return false }
        if !target.app.isActive {
            guard target.app.activate(options:[]) else { return false }
            // NSRunningApplication refreshes active state on the main run loop.
            for _ in 0..<10 where !target.app.isActive {
                RunLoop.current.run(until:Date(timeIntervalSinceNow:0.02))
            }
        }
        let key = CGKeyCode(shortcut.binding.code)
        guard let down = CGEvent(keyboardEventSource:nil, virtualKey:key, keyDown:true),
              let up = CGEvent(keyboardEventSource:nil, virtualKey:key, keyDown:false) else { return false }
        down.flags = shortcut.binding.flags
        up.flags = shortcut.binding.flags
        guard unchanged(), target.app.isActive,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return false }
        // A paired key release always follows a press to this same PID. No
        // global event tap, clipboard, text insertion or automatic retries.
        down.postToPid(pid)
        up.postToPid(pid)
        return true
    }

    func commands(for target: Target, invoke id: String?) -> [String:Any] {
        let start = ProcessInfo.processInfo.systemUptime
        let ok = ["ok":true]
        let unsupported = ["error":"unsupported"]
        let denied = ["error":"permission"]
        let stale = ["error":"changed"]
        let source = tree()
        guard let window = source.window() else {
            if id != nil { return unsupported }
            return ["ok":true,"commands":[[String:String]]()]
        }
        var shortcuts = [[String:String]]()
        if let shortcut = EditorShortcut(bundle:target.id), let focus = canvas(in:window),
           signedEditor(target), CGPreflightPostEventAccess() {
            let item = shortcut.descriptor(instance:target.instance,window:source.identity(window),focus:source.identity(focus))
            if let id, item["id"] == id {
                guard target.uniqueLaunch else { return stale }
                guard AXIsProcessTrusted() else { return denied }
                return send(shortcut,to:target,window:window,focus:focus,before:start+4.8) ? ok : unsupported
            }
            shortcuts.append(item)
        }
        var scan = CommandScan(tree:source,instance:target.instance,window:window,deadline:start+3.2)
        let found = scan.collect()
        guard target.uniqueLaunch else { return stale }
        guard AXIsProcessTrusted() else { return denied }
        guard let current = currentWindow(), CFEqual(current,window) else { return unsupported }
        guard let id else {
            return ["ok":true, "commands":shortcuts + found.map(\.summary), "truncated":scan.truncated]
        }
        guard let candidate = found.first(where:{ $0.id == id }) else { return unsupported }
        var verify = CommandScan(tree:source,instance:target.instance,window:current,deadline:start+4.2)
        guard let checked = verify.collect(recheck:candidate).first, checked.id == id,
              CFEqual(checked.element,candidate.element), belongs(checked.element),
              let last = currentWindow(), CFEqual(last,current),
              ProcessInfo.processInfo.systemUptime < start+4.9 else { return unsupported }
        guard target.uniqueLaunch else { return stale }
        guard AXIsProcessTrusted() else { return denied }
        return Action.press(checked.element).perform() ? ok : ["error":"failed"]
    }
}
