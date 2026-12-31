// Compile with AppControl.swift and -D APP_CONTROL_TESTS -parse-as-library.
// No NSWorkspace, Accessibility requests, app launches or keyboard events.
import AppKit
import Foundation

private final class Node {
    let id = UUID().uuidString
    var role: String
    var name: String
    var enabled = true
    var pressable = true
    var available = true
    var subrole: String?
    var children: [Node]?
    init(_ role: String, _ name: String = "", _ children: [Node]? = []) {
        self.role = role
        self.name = name
        self.children = children
    }
}

@main
private struct Tests {
    static func main() throws {
        let zoom = Node("AXMenuItem","Zoom In")
        let rotate = Node("AXMenuItem","Rotate Right")
        let disabled = Node("AXMenuItem","Export…")
        disabled.enabled = false
        let readFailure = Node("AXMenuItem","Save As…",nil)
        let recent = Node("AXMenuItem","Open Recent",[Node("AXMenu","",[Node("AXMenuItem","New")])])
        let transform = Node("AXMenuItem","Transform",[Node("AXMenu","",[rotate])])
        let menu = Node("AXMenu","",[zoom,rotate,disabled,readFailure,recent,transform,
            Node("AXMenuItem","Close Window"), Node("AXMenuItem","Document title"),
            Node("AXMenuItem","Run Script"), Node("AXMenuItem","Delete"), Node("AXMenuItem","Send")])
        let view = Node("AXMenuBarItem","View",[menu])
        let bar = Node("AXMenuBar","",[view,
            Node("AXMenuBarItem","Window",[Node("AXMenu","",[Node("AXMenuItem","New")])]),
            Node("AXMenuBarItem","Services",[Node("AXMenu","",[Node("AXMenuItem","Open")])])])
        let play = Node("AXButton","Play")
        let inaccessible = Node("AXButton","Preview")
        inaccessible.pressable = false
        let foreign = Node("AXButton","Search")
        foreign.available = false
        let close = Node("AXButton","Stop")
        close.subrole = "AXCloseButton"
        let toolbar = Node("AXToolbar","",[play,inaccessible,foreign,close,Node("AXButton","Delete"),
            Node("AXButton","Allow"), Node("AXButton","Personal Info"), Node("AXButton",""),
            Node("AXButton","Next"), Node("AXButton","Next")])
        let window = Node("AXWindow","Private document",[
            toolbar,Node("AXTextField","Private value",[Node("AXButton","Refresh")]),
            Node("AXWebArea","",[Node("AXButton","Find")]), Node("AXSheet","",[Node("AXButton","Pause")])])
        var labelled = Set<String>()
        let tree = PublicTree<Node>(window:{window},menuBar:{bar},identity:{$0.id},info:{ node in
            node.available ? ElementInfo(role:node.role,enabled:node.enabled,subrole:node.subrole) : nil
        },children:{$0.children},label:{ node, _ in
            precondition(["AXMenuBarItem","AXMenuItem","AXButton"].contains(node.role))
            labelled.insert(node.id)
            return node.name
        },pressable:{$0.pressable})
        func scan(instance: String = "a", parent: Node = window, only: FoundCommand<Node>? = nil) -> [FoundCommand<Node>] {
            var reader = CommandScan(tree:tree,instance:instance,window:parent,deadline:ProcessInfo.processInfo.systemUptime+2)
            return reader.collect(recheck:only)
        }
        let first = scan()
        precondition(first.map(\.label) == ["View › Zoom In","View › Rotate Right","View › Transform › Rotate Right","Play"])
        precondition(!labelled.contains(foreign.id) && !labelled.contains(disabled.id))
        precondition(first.allSatisfy { PublicCommand.validID($0.id) && $0.summary.count == 3 })
        precondition(first.map(\.id) == scan().map(\.id))
        precondition(Set(first.map(\.id)).isDisjoint(with:scan(instance:"b").map(\.id)))
        let other = Node("AXWindow","Other",window.children)
        precondition(Set(first.map(\.id)).isDisjoint(with:scan(parent:other).map(\.id)))
        print("ok 1 - scoped public menus, nested items and buttons only")
        for command in first {
            precondition(scan(only:command).first?.id == command.id)
        }
        play.role = "AXTextField"
        precondition(scan(only:first.last).isEmpty)
        play.role = "AXButton"
        play.enabled = false
        precondition(scan(only:first.last).isEmpty)
        play.enabled = true
        play.name = "Pause"
        precondition(scan(only:first.last).first?.id != first.last?.id)
        toolbar.children?[0] = Node("AXButton","Play")
        precondition(scan(only:first.last).first?.id != first.last?.id)
        menu.children?.swapAt(0,1)
        precondition(scan(only:first[0]).first?.id != first[0].id)
        view.enabled = false
        precondition(scan(only:first[2]).isEmpty)
        print("ok 2 - changes to window, launch, identity, roles, labels, ancestry or enabled state invalidate a command")
        for text in ["", "delete", "Run Shell Script", "Open Recent", "Send", "Sign In", "Password",
                     "Export /file", "New\nTab", "Save", "Share", "Undo Typing", "OK", "Open user.pdf"] {
            precondition(!PublicCommand.action(text))
        }
        for id in [String(repeating:"A",count:64),String(repeating:"9",count:65),"",first[0].id+"\n"] {
            precondition(!PublicCommand.validID(id))
        }
        print("ok 3 - rejects sensitive and dynamic labels, invalid handles")
        let apps = ["org.blenderfoundation.blender","com.adobe.Photoshop","com.unity3d.UnityEditor5.x",
                    "com.adobe.PremierePro.25","com.lemon.lvoverseas"]
        for id in apps {
            let command = EditorShortcut(bundle:id)!
            let action = command.descriptor(instance:"a",window:"b",focus:"c")
            precondition(action["kind"] == "shortcut" && PublicCommand.validID(action["id"]!))
            precondition(action != command.descriptor(instance:"a",window:"b",focus:"d"))
            precondition(EditorShortcut(bundle:id+".test") == nil)
            precondition(command.binding.flags == .maskCommand || command.binding.label.hasSuffix("F3"))
        }
        precondition(EditorShortcut(bundle:"com.unity3d.unityhub") == nil)
        precondition(EditorShortcut.permitsFocus("AXWindow",editable:false))
        precondition(EditorShortcut.permitsFocus("AXGroup",editable:false))
        precondition(!EditorShortcut.permitsFocus("AXGroup",editable:true))
        for role in ["AXTextField","AXTextArea","AXSheet","AXDialog","AXSecureTextField","AXComboBox","AXWebArea"] {
            precondition(!EditorShortcut.permitsFocus(role,editable:false))
        }
        print("ok 4 - five fixed editor bindings only, no arbitrary input or editable focus")
        precondition(PublicCommand.action("play"))
        let panels = ["Inspector","Sidebar","Toolbar","Status Bar","Tab Bar","Tools","Navigator",
                      "Timeline","Preview","Library","Layers","Properties","Rulers","Grid","Guides","Overlays"]
        let actions = ["Show ", "Hide ", "Toggle "].flatMap { prefix in panels.map { prefix + $0 } }
        bar.children = ["File","Edit","View"].map { title in
            Node("AXMenuBarItem",title,[Node("AXMenu","",actions.map { Node("AXMenuItem",$0) })])
        }
        window.children = actions.map { Node("AXButton",$0) } + (0...100).map { _ in Node("AXButton","") }
        var capped = CommandScan(tree:tree,instance:"a",window:window,deadline:ProcessInfo.processInfo.systemUptime+1)
        let records = capped.collect().map(\.summary)
        let bytes = try JSONSerialization.data(withJSONObject:records).count
        precondition(capped.truncated && records.count == 159 && bytes < 245_000)
        var expired = CommandScan(tree:tree,instance:"a",window:window,deadline:0)
        precondition(expired.collect().isEmpty && expired.truncated)
        print("ok 5 - scans are bounded by time, child count and output size")
    }
}
