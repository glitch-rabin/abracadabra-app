import AppKit
import WebKit

// Checks for the abracadabra window, run inside a real (invisible) window with a real web page.
// Run them with: zsh mac/tests/run.sh

@MainActor
final class Run {
    private(set) var failed = 0
    private(set) var passed = 0
    private var broken = false

    func expect(_ ok: Bool, _ what: String) {
        if ok { return }
        broken = true
        print("      not true: \(what)")
    }

    /// Run only the checks whose name contains this: ONLY="minimized" zsh mac/tests/run.sh
    private let only = ProcessInfo.processInfo.environment["ONLY"] ?? ""

    func test(_ name: String, _ body: () async -> Void) async {
        if !only.isEmpty && !name.contains(only) { return }
        broken = false
        print("  \(name)")
        await body()
        if broken { failed += 1; print("      FAIL") } else { passed += 1 }
    }
}

@MainActor
func until(_ seconds: TimeInterval = 5, _ condition: () async -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end {
        if await condition() { return true }
        try? await Task.sleep(nanoseconds: 50_000_000)
    }
    return await condition()
}

@MainActor
final class Once {
    var done = false
}

/// Runs a line of script in the page. A page that has crashed never answers, so this gives up after 2 seconds
/// (`patience`: after that many instead, for a page that may only be busy).
@MainActor
func js(_ view: WKWebView, _ source: String, patience: TimeInterval = 2) async -> Any? {
    await withCheckedContinuation { (finish: CheckedContinuation<Any?, Never>) in
        let once = Once()
        let answer: @MainActor (Any?) -> Void = { value in
            if once.done { return }
            once.done = true
            finish.resume(returning: value)
        }
        view.evaluateJavaScript(source) { value, _ in answer(value) }
        DispatchQueue.main.asyncAfter(deadline: .now() + patience) { answer(nil) }
    }
}

@MainActor
func text(_ view: WKWebView, _ source: String) async -> String {
    (await js(view, source)) as? String ?? ""
}

/// The stand-in page, served by mac/tests/page-server.mjs.
final class PageServer {
    private let process = Process()
    let port: Int

    static var node: String { ProcessInfo.processInfo.environment["NODE"] ?? "/usr/local/bin/node" }
    static var script: String { ProcessInfo.processInfo.environment["PAGE_SERVER"] ?? "mac/tests/page-server.mjs" }

    /// `lockedHome`: it answers its owner only, with the passes made from the secret in that folder.
    /// `asksAt`: it is a stranger that hands the window's question on to the real one on that port.
    init(port: Int = 0, lockedHome: URL? = nil, asksAt: Int? = nil) throws {
        let out = Pipe()
        process.executableURL = URL(fileURLWithPath: Self.node)
        process.arguments = [Self.script, String(port)]
        var more: [String: String] = [:]
        if let lockedHome { more["LOCKED_HOME"] = lockedHome.path }
        if let asksAt { more["ASKS_AT"] = String(asksAt) }
        process.environment = ProcessInfo.processInfo.environment.merging(more) { $1 }
        process.standardOutput = out
        try process.run()
        let line = String(data: out.fileHandleForReading.availableData, encoding: .utf8) ?? ""
        guard let found = Int(line.replacingOccurrences(of: "PORT ", with: "").trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw NSError(domain: "tests", code: 1, userInfo: [NSLocalizedDescriptionKey: "the test page did not start: \(line)"])
        }
        self.port = found
    }

    var url: URL { URL(string: "http://127.0.0.1:\(port)/")! }
    func stop() { process.terminate() }

    /// Asks the test server something from outside the page, so the page itself is left alone.
    func ask(_ path: String) async -> String {
        var request = URLRequest(url: URL(string: path, relativeTo: url)!)
        request.timeoutInterval = 2
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, _) = try? await URLSession.shared.data(for: request) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }
}

@MainActor
final class Outside {
    var opened: [URL] = []
}

/// A stand-in for the Mac's notifications: it answers what the check tells it to, and remembers what it was asked.
@MainActor
final class FakeAlerts: Alerts {
    var allowed = "default"
    var answerWhenAsked = "granted"
    var asked = 0
    var shown: [[String]] = []
    var opened: () -> Void = {}

    func state() async -> String { allowed }
    func ask() async -> String {
        asked += 1
        allowed = answerWhenAsked
        return allowed
    }
    func show(title: String, body: String, tag: String) { shown.append([title, body, tag]) }
}

/// A stand-in for the Mac's "choose a file" window: it hands back what the check tells it to.
@MainActor
final class FakePicker {
    var give: [URL]? = nil
    var asked: [Bool] = []
}

/// A stand-in for files being dragged in from the Finder. The window is handed this the same way
/// the Mac hands it a real drag, so the page gets a real drop. The files travel on a pasteboard of
/// their own: your clipboard is not touched.
@MainActor
final class FakeDrag: NSObject, @preconcurrency NSDraggingInfo {
    private let board: NSPasteboard
    private let window: NSWindow
    private let point: NSPoint

    init(files: [URL], over view: NSView) {
        board = NSPasteboard(name: NSPasteboard.Name("abracadabra-check-\(UUID().uuidString)"))
        board.clearContents()
        board.writeObjects(files as [NSURL])
        let names = NSPasteboard.PasteboardType("NSFilenamesPboardType") // how the Finder lists dragged files
        board.addTypes([names], owner: nil)
        board.setPropertyList(files.map(\.path), forType: names)
        window = view.window!
        // The middle of the window, or DROP_AT="0.5,0.9": how far across and how far down, from the top left.
        let at = (ProcessInfo.processInfo.environment["DROP_AT"] ?? "0.5,0.5").split(separator: ",").compactMap { Double($0) }
        let across = at.count == 2 ? at[0] : 0.5
        let down = at.count == 2 ? at[1] : 0.5
        let y = view.isFlipped ? view.bounds.height * down : view.bounds.height * (1 - down)
        point = view.convert(NSPoint(x: view.bounds.width * across, y: y), to: nil)
    }

    func discard() { board.releaseGlobally() }

    var draggingDestinationWindow: NSWindow? { window }
    var draggingSourceOperationMask: NSDragOperation { [.copy, .generic] }
    var draggingLocation: NSPoint { point }
    var draggedImageLocation: NSPoint { point }
    var draggedImage: NSImage? { nil }
    var draggingPasteboard: NSPasteboard { board }
    var draggingSource: Any? { nil }
    var draggingSequenceNumber: Int { 1 }
    func slideDraggedImage(to screenPoint: NSPoint) {}
    override func namesOfPromisedFilesDropped(atDestination dropDestination: URL) -> [String]? { nil }
    var draggingFormation: NSDraggingFormation = .default
    var animatesToDestination = false
    var numberOfValidItemsForDrop = 1
    func enumerateDraggingItems(options enumOpts: NSDraggingItemEnumerationOptions = [], for view: NSView?, classes classArray: [AnyClass], searchOptions: [NSPasteboard.ReadingOptionKey: Any] = [:], using block: @escaping (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
    var springLoadingHighlight: NSSpringLoadingHighlight { .none }
    func resetSpringLoading() {}
}

/// Drag files over the window and let go, the way the Mac does it. Returns whether the window took the drop.
@MainActor
func dropFiles(_ files: [URL], on shell: Shell) async -> Bool {
    let drag = FakeDrag(files: files, over: shell.webView)
    _ = shell.webView.draggingEntered(drag)
    // The page answers a moment later whether it wants the files.
    _ = await until(2) { shell.webView.draggingUpdated(drag) != [] }
    var taken = false
    if shell.webView.prepareForDragOperation(drag) {
        taken = shell.webView.performDragOperation(drag)
        shell.webView.concludeDragOperation(drag)
    }
    // The page reads the files a moment after the drop, so the pasteboard has to outlive it.
    try? await Task.sleep(nanoseconds: 800_000_000)
    drag.discard()
    return taken
}

/// A small file to pick or drop, in a folder of its own.
func checkFile(_ name: String, _ words: String) -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("abracadabra-check-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appendingPathComponent(name)
    try? Data(words.utf8).write(to: file)
    return file
}

@MainActor var keep: [Shell] = []

/// No microphone, permission request, audio session or Speech service in tests.
@MainActor
final class TestDictationInput: DictationInput {
    var receive: (@MainActor (DictationUpdate) -> Void)?
    var problem: DictationProblem?
    var setupDelay: UInt64 = 0
    var prepared = 0
    var starts = 0
    var finishes = 0
    var cancellations = 0

    func prepare(language: String?) async throws {
        prepared += 1
        if setupDelay > 0 { try? await Task.sleep(nanoseconds: setupDelay) }
        if let problem { throw problem }
    }

    func start(_ receive: @escaping @MainActor (DictationUpdate) -> Void) throws {
        starts += 1
        self.receive = receive
    }

    func finish() { finishes += 1 }
    func cancel() { cancellations += 1 }
}

/// What the window was asked to do by the page: "move" (follow the pointer) or "double click" (what a title bar does).
@MainActor
final class Asked {
    var of: [String] = []
    var held = true // is the mouse button still down when the page asks?
}

@MainActor
func makeShell(url: URL, start: String = "", wait: TimeInterval = 5, outside: Outside? = nil, alerts: Alerts? = nil, picker: FakePicker? = nil, asked: Asked? = nil, dictation: DictationConfig? = nil, capture: (@MainActor () async throws -> Data?)? = nil, pass: URL? = nil) -> Shell {
    var config = ShellConfig(url: url)
    config.pass = pass
    config.alerts = alerts
    config.dictation = dictation
    // A test process must never capture the real desktop.
    config.captureReference = capture ?? { nil }
    if let asked {
        config.moveWindow = { _, _ in asked.of.append("move") }
        config.titleBarDoubleClick = { _ in asked.of.append("double click") }
        config.pressIsHeld = { asked.held }
    }
    if let picker {
        config.chooseFiles = { many, _, done in
            picker.asked.append(many)
            done(picker.give)
        }
    }
    config.start = start
    config.waitForStart = wait
    config.store = .nonPersistent()
    config.remember = nil
    config.openOutside = { outside?.opened.append($0) }
    let shell = Shell(config: config)
    shell.window.alphaValue = 0 // a real window, but nothing flashes on the screen
    shell.window.ignoresMouseEvents = true
    keep.append(shell)
    return shell
}

@MainActor
func loaded(_ shell: Shell, title: String = "test page", within seconds: TimeInterval = 8) async -> Bool {
    await until(seconds) { await text(shell.webView, "document.title") == title }
}

@MainActor
func menuItem(_ action: Selector) -> NSMenuItem? {
    func find(in menu: NSMenu?) -> NSMenuItem? {
        for item in menu?.items ?? [] {
            if item.action == action { return item }
            if let found = find(in: item.submenu) { return found }
        }
        return nil
    }
    return find(in: NSApp.mainMenu)
}

@MainActor
func runAll() async -> Int {
    let run = Run()
    let server: PageServer
    do { server = try PageServer() } catch {
        print("could not start the test page: \(error.localizedDescription)")
        return 1
    }
    defer { server.stop() }

    print("the window")

    await run.test("shows the page in a window called abracadabra") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "the page loads")
        run.expect(shell.window.isVisible, "the window is showing")
        run.expect(shell.window.title == "abracadabra", "the window is called abracadabra, not \"\(shell.window.title)\"")
        shell.window.orderOut(nil)
    }

    await run.test("closing the window takes it off the screen but keeps the page alive") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        _ = await js(shell.webView, "window.mark = 'kept'")
        shell.window.performClose(nil)
        run.expect(await until(2) { !shell.window.isVisible }, "the window is off the screen")
        run.expect(await text(shell.webView, "window.mark") == "kept", "the page is still loaded behind it")
    }

    await run.test("opening the app again brings the same window back, without reloading") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        _ = await js(shell.webView, "window.mark = 'kept'")
        shell.window.performClose(nil)
        _ = await until(2) { !shell.window.isVisible }
        _ = shell.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
        run.expect(await until(2) { shell.window.isVisible }, "the window is back on the screen")
        run.expect(await text(shell.webView, "window.mark") == "kept", "the page did not reload")
        shell.window.orderOut(nil)
    }

    await run.test("opening the app again brings a minimized window back") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        shell.window.miniaturize(nil)
        run.expect(await until(4) { shell.window.isMiniaturized }, "setup: the window is minimized")
        _ = shell.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
        run.expect(await until(4) { !shell.window.isMiniaturized && shell.window.isVisible }, "the window is back on the screen")
        shell.window.orderOut(nil)
    }

    print("links")

    await run.test("a link to another site opens in the browser, not in the window") {
        let outside = Outside()
        let shell = makeShell(url: server.url, outside: outside)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        _ = await js(shell.webView, "document.querySelector('#outside').click()")
        run.expect(await until(3) { outside.opened.map(\.absoluteString) == ["https://example.com/outside"] }, "the browser was asked to open it (got \(outside.opened))")
        run.expect(await text(shell.webView, "document.title") == "test page", "the window still shows its own page")
        shell.window.orderOut(nil)
    }

    await run.test("a link that asks for a new tab opens in the browser too") {
        let outside = Outside()
        let shell = makeShell(url: server.url, outside: outside)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        _ = await js(shell.webView, "document.querySelector('#tab').click()")
        run.expect(await until(3) { outside.opened.map(\.absoluteString) == ["https://example.com/tab"] }, "the browser was asked to open it (got \(outside.opened))")
        run.expect(await text(shell.webView, "document.title") == "test page", "the window still shows its own page")
        shell.window.orderOut(nil)
    }

    await run.test("a link on its own address stays in the window") {
        let outside = Outside()
        let shell = makeShell(url: server.url, outside: outside)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.isVisible, "setup: the window is showing")
        _ = await js(shell.webView, "document.querySelector('#inside').click()")
        run.expect(await loaded(shell, title: "other page", within: 4), "the window shows the linked page")
        run.expect(outside.opened.isEmpty, "the browser was left alone")
        shell.window.orderOut(nil)
    }

    await run.test("a page script that opens a new window sends it to the browser") {
        let outside = Outside()
        let shell = makeShell(url: server.url, outside: outside)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "window.open('https://example.com/opened'); 1")
        run.expect(await until(3) { outside.opened.map(\.absoluteString) == ["https://example.com/opened"] }, "the browser was asked to open it (got \(outside.opened))")
        run.expect(await text(shell.webView, "document.title") == "test page", "the window still shows its own page")
        shell.window.orderOut(nil)
    }

    print("when abracadabra is not running yet")

    await run.test("it starts it, says so, and shows the page once it is up") {
        let port = Int.random(in: 47100...47899)
        let pidFile = NSTemporaryDirectory() + "abra-test-\(port).pid"
        let start = "\"\(PageServer.node)\" \"\(PageServer.script)\" \(port) >/dev/null 2>&1 & echo $! > \"\(pidFile)\""
        let shell = makeShell(url: URL(string: "http://127.0.0.1:\(port)/")!, start: start, wait: 10)
        shell.start()
        run.expect(await until(4) { await text(shell.webView, "document.body ? document.body.innerText : ''").contains("Starting") }, "it says it is starting")
        run.expect(await loaded(shell, within: 12), "the page shows once it is up")
        if let pid = Int32((try? String(contentsOfFile: pidFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "") { kill(pid, SIGTERM) }
        try? FileManager.default.removeItem(atPath: pidFile)
        shell.window.orderOut(nil)
    }

    // The downloaded app carries its server (OwnServer.swift). A stand-in here: it says one line, then waits until it is let go of.
    await run.test("its own server: it waits for its word, signs in where that says, and lets go of it when you quit") {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("abra-own-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        let gone = home.appendingPathComponent("gone")
        guard let locked = try? PageServer(lockedHome: home) else { return run.expect(false, "setup: the locked server starts") }
        defer { locked.stop() }
        var config = ShellConfig(url: URL(string: "http://127.0.0.1:9/")!) // not the place: only the server knows it
        config.store = .nonPersistent()
        config.remember = nil
        config.captureReference = { nil }
        config.waitForStart = 5
        let line = "{\"url\":\"\(locked.url.absoluteString)\",\"pass\":\"\(home.path)/pass\"}"
        config.server = OwnServer(program: URL(fileURLWithPath: "/bin/sh"), arguments: ["-c", "sleep 1; echo '\(line)'; cat >/dev/null; touch '\(gone.path)'"])
        let shell = Shell(config: config)
        shell.window.alphaValue = 0
        shell.window.ignoresMouseEvents = true
        keep.append(shell)
        shell.start()
        run.expect(await until(3) { await text(shell.webView, "document.body ? document.body.innerText : ''").contains("Starting") }, "it says it is starting")
        run.expect(await loaded(shell, within: 8), "the page shows, and the window was let in")
        run.expect(!FileManager.default.fileExists(atPath: gone.path), "the server is held on to meanwhile")
        shell.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification))
        run.expect(FileManager.default.fileExists(atPath: gone.path), "it stopped before the app is gone")
        shell.window.orderOut(nil)
    }

    await run.test("its own server cannot start: the window says why, and offers to try again") {
        var config = ShellConfig(url: URL(string: "http://127.0.0.1:9/")!)
        config.store = .nonPersistent()
        config.remember = nil
        config.waitForStart = 5
        config.server = OwnServer(program: URL(fileURLWithPath: "/bin/sh"), arguments: ["-c", "echo '{\"error\":\"The ports are taken.\"}'"])
        let shell = Shell(config: config)
        shell.window.alphaValue = 0
        shell.window.ignoresMouseEvents = true
        keep.append(shell)
        shell.start()
        run.expect(await until(4) { await text(shell.webView, "document.body ? document.body.innerText : ''").contains("The ports are taken.") }, "it says why")
        run.expect(await text(shell.webView, "document.querySelector('#again') ? 'yes' : 'no'") == "yes", "it offers to try again")
        shell.window.orderOut(nil)
    }

    await run.test("if it never comes up it says so, and Try again works later") {
        let port = Int.random(in: 47900...48699)
        let shell = makeShell(url: URL(string: "http://127.0.0.1:\(port)/")!, start: "true", wait: 1)
        shell.start()
        run.expect(await until(6) { await text(shell.webView, "document.body ? document.body.innerText : ''").contains("not running") }, "it says abracadabra is not running")
        let late = try? PageServer(port: port)
        _ = await js(shell.webView, "document.querySelector('#again').click()")
        run.expect(await loaded(shell, within: 8), "Try again shows the page once it is up")
        late?.stop()
        shell.window.orderOut(nil)
    }

    print("reload")

    await run.test("Reload loads the page again") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "window.mark = 'old'")
        shell.reload(nil)
        run.expect(await until(5) { await text(shell.webView, "document.title + '/' + typeof window.mark") == "test page/undefined" }, "the page was loaded fresh")
        shell.window.orderOut(nil)
    }

    await run.test("Reload on the not-running note tries the page again") {
        let port = Int.random(in: 48700...49499)
        let shell = makeShell(url: URL(string: "http://127.0.0.1:\(port)/")!, start: "true", wait: 1)
        shell.start()
        run.expect(await until(6) { await text(shell.webView, "document.body ? document.body.innerText : ''").contains("not running") }, "setup: it says abracadabra is not running")
        let late = try? PageServer(port: port)
        shell.reload(nil)
        run.expect(await loaded(shell, within: 8), "the page shows")
        late?.stop()
        shell.window.orderOut(nil)
    }

    await run.test("if the page crashes, it loads again by itself") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "window.mark = 'old'")
        // Kill the page's own process from the outside, the way a real crash looks to the window.
        guard let pagePid = shell.webView.value(forKey: "_webProcessIdentifier") as? Int32, pagePid > 0 else {
            run.expect(false, "setup: this macOS tells the check which process the page runs in")
            return
        }
        kill(pagePid, SIGKILL)
        run.expect(await until(10) { await text(shell.webView, "document.title + '/' + typeof window.mark") == "test page/undefined" }, "the page is back, loaded fresh")
        shell.window.orderOut(nil)
    }

    print("a native window")

    /// Where the window's three buttons end, and how far their middle is from the top of the window.
    func lights(_ shell: Shell) -> (right: Int, mid: Int) {
        guard let zoom = shell.window.standardWindowButton(.zoomButton) else { return (0, 0) }
        let box = zoom.convert(zoom.bounds, to: nil)
        return (Int(box.maxX.rounded()), Int((shell.window.frame.height - box.midY).rounded()))
    }

    /// A press of the mouse button on the page, this far from the left and from the top.
    func press(_ shell: Shell, x: CGFloat, fromTop y: CGFloat, clicks: Int = 1) {
        let at = NSPoint(x: x, y: shell.window.frame.height - y)
        if let down = NSEvent.mouseEvent(with: .leftMouseDown, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: shell.window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1) {
            shell.window.sendEvent(down)
        }
    }

    await run.test("the page runs under the title bar, and is told where the window's three buttons sit") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(shell.window.styleMask.contains(.fullSizeContentView), "the page reaches the top edge of the window")
        run.expect(shell.window.titlebarAppearsTransparent && shell.window.titleVisibility == .hidden && shell.window.titlebarSeparatorStyle == .none, "the title bar is bare: no colour, title or line of its own, so what you see there is the page")
        run.expect(shell.window.appearance == nil, "the page still sees the Mac's own light or dark setting")
        let at = lights(shell)
        run.expect(at.right > 70 && at.mid > 20, "the buttons sit further in than on a bare window, with room around them (they end at \(at.right), their middle is \(at.mid) from the top)")
        run.expect(await text(shell.webView, "document.documentElement.dataset.shell || ''") == "mac", "the page is told it runs in the Mac window")
        let told = await text(shell.webView, "getComputedStyle(document.documentElement).getPropertyValue('--lights-right').trim() + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--lights-mid').trim()")
        run.expect(told == "\(at.right)px \(at.mid)px", "the page is told where the buttons end and where their middle is (it was told \"\(told)\")")
        let frame = shell.window.contentView!.superview!
        let hit = frame.hitTest(NSPoint(x: 300, y: frame.bounds.height - 12))
        run.expect(hit != nil && (hit === shell.webView || hit!.isDescendant(of: shell.webView)), "a click at the top edge goes to the page, not to a title bar")
        shell.window.orderOut(nil)
    }

    await run.test("the page can move the window while you hold a press, and only then") {
        let asked = Asked()
        let shell = makeShell(url: server.url, asked: asked)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        let say = "window.webkit.messageHandlers.shell.postMessage({ kind: 'drag' }).catch(() => {}); 1"
        _ = await js(shell.webView, say)
        try? await Task.sleep(nanoseconds: 400_000_000)
        run.expect(asked.of == [], "without a press, a page cannot make the window move (\(asked.of))")
        press(shell, x: 300, fromTop: 12)
        _ = await js(shell.webView, say)
        run.expect(await until(2) { asked.of == ["move"] }, "after a press, the window follows the pointer (\(asked.of))")
        asked.held = false
        press(shell, x: 300, fromTop: 12)
        _ = await js(shell.webView, say)
        try? await Task.sleep(nanoseconds: 400_000_000)
        run.expect(asked.of == ["move"], "a press that was let go already moves nothing (\(asked.of))")
        shell.window.orderOut(nil)
    }

    await run.test("a double press on the page's top strip does what a double click on a title bar does") {
        let asked = Asked()
        let shell = makeShell(url: server.url, asked: asked)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        press(shell, x: 300, fromTop: 12, clicks: 2)
        _ = await js(shell.webView, "window.webkit.messageHandlers.shell.postMessage({ kind: 'zoom' }).catch(() => {}); 1")
        run.expect(await until(2) { asked.of == ["double click"] }, "the window does it (\(asked.of))")
        shell.window.orderOut(nil)
    }

    await run.test("capturing a reference requires a fresh user activation for every image") {
        var count = 0
        let shell = makeShell(url: server.url, capture: {
            count += 1
            return Data([1, 2, 3])
        })
        shell.start()
        run.expect(await loaded(shell), "the local page loads")
        let ask = "window.answer = ''; window.webkit.messageHandlers.shell.postMessage({kind:'captureReference'}).then(x => window.answer = x, () => window.answer = 'blocked'); 1"
        _ = await js(shell.webView, ask)
        run.expect(await until { await text(shell.webView, "window.answer") == "blocked" }, "a page alone cannot start the picker")
        let release = NSEvent.mouseEvent(with: .leftMouseUp, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: shell.window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 0)!
        (shell.window as? ShellWindow)?.note(release)
        _ = await js(shell.webView, ask)
        run.expect(await until { await text(shell.webView, "window.answer") == "AQID" }, "the selected bytes return to the originating page")
        _ = await js(shell.webView, ask)
        run.expect(await until { await text(shell.webView, "window.answer") == "blocked" } && count == 1, "the same activation cannot capture again")
        shell.window.orderOut(nil)
    }

    await run.test("dictation permissions, cancellation during setup, and privacy recovery") {
        let source = TestDictationInput()
        var settings: [String] = []
        var config = DictationConfig(input: { source })
        config.openPrivacy = { settings.append($0.absoluteString); return true }
        config.permissionLimit = 0.15
        let voice = Dictation(config: config, foreground: { true }, send: { _ in run.expect(false, "no events before listening") })
        let id = UUID().uuidString
        let start = ["id": id, "action": "start", "lang": "en-US"]
        _ = await voice.handle(["id": "bad", "action": "start"], activated: true)
        _ = await voice.handle(["id": id, "action": "start", "lang": "../"], activated: true)
        _ = await voice.handle(start, activated: false)
        run.expect(source.prepared == 0, "malformed or unprompted start rejected")
        for permission in ["microphone", "speech"] {
            source.problem = DictationProblem("Denied", permission: permission)
            let response = await voice.handle(start, activated: true)
            run.expect(response["ok"] as? Bool == false && response["permission"] as? String == permission, "denial identifies the required permission")
            _ = await voice.handle(["id": id, "action": "settings", "permission": permission], activated: true)
        }
        _ = await voice.handle(["id": id, "action": "settings", "permission": "speech"], activated: false)
        _ = await voice.handle(["id": id, "action": "settings", "permission": "other"], activated: true)
        run.expect(settings.map { $0.components(separatedBy: "?").last ?? "" } == ["Privacy_Microphone", "Privacy_SpeechRecognition"], "only approved settings panes after a gesture")
        source.problem = nil
        source.setupDelay = 1_000_000_000
        let waiting = Task { @MainActor in await voice.handle(start, activated: true) }
        run.expect(await until { source.prepared == 3 }, "setup underway")
        let busy = await voice.handle(start, activated: true)
        run.expect(busy["ok"] as? Bool == false, "second start refused")
        _ = await voice.handle(["id": id, "action": "cancel"], activated: false)
        run.expect(await waiting.value["ok"] as? Bool == false, "pending start resolved on cancel")
        let timeout = await voice.handle(start, activated: true)
        run.expect((timeout["error"] as? String)?.contains("timed out") == true && source.starts == 0, "stale authorizations never start audio")
    }

    await run.test("dictation time limits, transcript bounds, stale callbacks and background cleanup") {
        let source = TestDictationInput()
        var events: [[String: String]] = []
        var config = DictationConfig(input: { source })
        config.recordingLimit = 0.15
        config.finalLimit = 0.1
        let voice = Dictation(config: config, foreground: { true }, send: { events.append($0) })
        let id = UUID().uuidString
        let start = ["id": id, "action": "start"]
        _ = await voice.handle(start, activated: true)
        source.receive?(.words("first", final: false))
        let later = source.receive
        _ = await voice.handle(["id": UUID().uuidString, "action": "stop"], activated: false)
        run.expect(source.finishes == 0, "another composer cannot stop this recording")
        voice.lostFocus()
        run.expect(source.cancellations == 1 && events.compactMap { $0["type"] } == ["partial", "end"], "focus loss immediately releases input")
        events.removeAll()
        _ = await voice.handle(start, activated: true)
        later?(.words("late", final: true))
        source.receive?(.words("last partial", final: false))
        source.receive?(.words("last partial", final: false))
        run.expect(await until(2) { events.last?["type"] == "end" }, "bounded wait for a final")
        run.expect(events.compactMap { $0["type"] } == ["partial", "final", "end"] && events[1]["text"] == "last partial", "the last partial survives a timeout exactly once")
        run.expect(source.cancellations == 2 && source.finishes == 1, "deadline stops the microphone and releases the task")
        events.removeAll()
        _ = await voice.handle(start, activated: true)
        source.receive?(.words(String(repeating: "a", count: 32_769), final: false))
        run.expect(events.compactMap { $0["type"] } == ["error", "end"], "oversize transcript stopped")
    }

    await run.test("dictation WebKit bridge requires a fresh gesture, main frame and app document") {
        let source = TestDictationInput()
        var config = DictationConfig(input: { source })
        config.foreground = { _ in true } // accessory test windows are never active
        config.openPrivacy = { _ in false }
        let shell = makeShell(url: server.url, dictation: config)
        shell.start()
        run.expect(await loaded(shell), "the local app page loads")
        let id = UUID().uuidString
        let start = "window.answer=''; window.webkit.messageHandlers.dictation.postMessage({action:'start',id:'\(id)',lang:'en-US'}).then(x=>window.answer=x.ok?'ok':'denied',()=>window.answer='blocked'); 1"
        let gesture = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [.option,.shift], timestamp: ProcessInfo.processInfo.systemUptime,
                                       windowNumber: shell.window.windowNumber, context: nil, characters: "D", charactersIgnoringModifiers: "D", isARepeat: false, keyCode: 2)!
        _ = await js(shell.webView, "window.events=[]; window.addEventListener('abra-dictation', e=>window.events.push(e.detail)); " + start)
        run.expect(await until { await text(shell.webView, "window.answer") == "denied" }, "start requires real activation")
        (shell.window as? ShellWindow)?.note(gesture)
        _ = await js(shell.webView, """
        const frame=document.createElement('iframe');
        frame.onload=()=>frame.contentWindow.webkit.messageHandlers.dictation.postMessage({action:"start",id:"\(id)"})
          .then(()=>window.child="accepted",()=>window.child="blocked");
        frame.src="/other"; document.body.append(frame); 1
        """)
        run.expect(await until(2) { await text(shell.webView, "window.child") == "blocked" } && source.starts == 0, "even a local subframe is refused")
        _ = await js(shell.webView, start)
        run.expect(await until { await text(shell.webView, "window.answer") == "ok" }, "keyboard shortcut starts dictation")
        let words = "A 'quote' \\ \"line\"\n'); window.injected=true; // 😀"
        source.receive?(.words("A", final: false))
        _ = await js(shell.webView, "window.webkit.messageHandlers.dictation.postMessage({action:'stop',id:'\(id)'}); 1")
        run.expect(await until { source.finishes == 1 }, "Stop immediately ends audio")
        source.receive?(.words(words, final: true))
        run.expect(await until { await text(shell.webView, "events.map(e=>e.type).join(',')") == "partial,final,end" }, "ordered events")
        run.expect(await text(shell.webView, "events[1].text") == words, "structured event carries the whole transcript")
        run.expect(await text(shell.webView, "String(!window.injected && events.every(e=>e.id==='\(id)'))") == "true", "session ID preserved and speech is data")
        _ = await js(shell.webView, start)
        run.expect(await until { await text(shell.webView, "window.answer") == "denied" }, "gesture is consumed")
        (shell.window as? ShellWindow)?.note(gesture)
        _ = await js(shell.webView, start)
        run.expect(await until { source.starts == 2 }, "second recording starts")
        shell.webView.load(URLRequest(url: server.url.appendingPathComponent("other")))
        run.expect(await loaded(shell, title: "other page") && source.cancellations == 2, "navigation tears down recording")
        (shell.window as? ShellWindow)?.note(gesture)
        _ = await js(shell.webView, start)
        run.expect(await until { await text(shell.webView, "window.answer") == "blocked" } && source.starts == 2, "other app documents cannot record")
        shell.window.orderOut(nil)
    }

    await run.test("the page says light or dark, and the window's own parts follow") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        let say = { (theme: String) in "window.webkit.messageHandlers.shell.postMessage({ kind: 'theme', theme: '\(theme)' }).catch(() => {}); 1" }
        _ = await js(shell.webView, say("dark"))
        run.expect(await until(2) { shell.window.appearance?.name == .darkAqua }, "dark page, dark window parts")
        _ = await js(shell.webView, say("light"))
        run.expect(await until(2) { shell.window.appearance?.name == .aqua }, "light page, light window parts")
        _ = await js(shell.webView, say("auto"))
        run.expect(await until(2) { shell.window.appearance == nil }, "a page that follows the Mac: so does the window")
        shell.window.orderOut(nil)
    }

    await run.test("the desktop can show through: the page lies on a sheet of the Mac's own see-through material") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        let sheet = shell.window.contentView as? NSVisualEffectView
        run.expect(sheet != nil && sheet?.blendingMode == .behindWindow, "under the page lies the Mac's material, the kind that shows what is behind the window")
        run.expect(shell.webView.superview === sheet, "the page lies right on it")
        run.expect((shell.webView.value(forKey: "drawsBackground") as? Bool) == false, "the page has no backing of its own, so its see-through parts show the sheet")
        shell.window.setContentSize(NSSize(width: 900, height: 620))
        shell.window.layoutIfNeeded()
        run.expect(sheet != nil && shell.webView.frame == sheet!.bounds, "the page fills the window, also after a change of size (\(shell.webView.frame))")
        shell.window.orderOut(nil)
    }

    await run.test("in full screen the page is told, so it keeps no room for buttons that are not there") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        NotificationCenter.default.post(name: NSWindow.didEnterFullScreenNotification, object: shell.window)
        run.expect(await until(2) { await text(shell.webView, "document.documentElement.dataset.fullscreen || ''") == "true" }, "the page hears that the window is full screen")
        NotificationCenter.default.post(name: NSWindow.didExitFullScreenNotification, object: shell.window)
        run.expect(await until(2) { await text(shell.webView, "document.documentElement.dataset.fullscreen || 'no'") == "no" }, "and that it is not any more")
        shell.window.orderOut(nil)
    }

    print("how it looks")

    await run.test("answers you missed show as a number on the Dock icon") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "document.title = '(3) some chat | abracadabra'; 1")
        run.expect(await until(3) { NSApp.dockTile.badgeLabel == "3" }, "the Dock icon shows 3 (it shows \(NSApp.dockTile.badgeLabel ?? "nothing"))")
        _ = await js(shell.webView, "document.title = 'some chat | abracadabra'; 1")
        run.expect(await until(3) { (NSApp.dockTile.badgeLabel ?? "").isEmpty }, "the number goes away once you have looked")
        shell.window.orderOut(nil)
    }

    print("alerts")

    await run.test("the page learns at the start that alerts are already allowed") {
        let alerts = FakeAlerts()
        alerts.allowed = "granted"
        let shell = makeShell(url: server.url, alerts: alerts)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(await until(3) { await text(shell.webView, "Notification.permission") == "granted" }, "the page sees alerts as allowed")
        run.expect(alerts.asked == 0, "nobody was asked again")
        shell.window.orderOut(nil)
    }

    await run.test("turning alerts on asks the Mac once and tells the page the answer") {
        let alerts = FakeAlerts()
        let shell = makeShell(url: server.url, alerts: alerts)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "Notification.requestPermission().then((answer) => { window.got = answer }); 1")
        run.expect(await until(3) { await text(shell.webView, "String(window.got) + '/' + Notification.permission") == "granted/granted" }, "the page hears yes")
        run.expect(alerts.asked == 1, "the Mac was asked once (asked \(alerts.asked) times)")
        shell.window.orderOut(nil)
    }

    await run.test("when the Mac says no, the page hears no") {
        let alerts = FakeAlerts()
        alerts.answerWhenAsked = "denied"
        let shell = makeShell(url: server.url, alerts: alerts)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "Notification.requestPermission().then((answer) => { window.got = answer }); 1")
        run.expect(await until(3) { await text(shell.webView, "String(window.got) + '/' + Notification.permission") == "denied/denied" }, "the page hears no")
        shell.window.orderOut(nil)
    }

    await run.test("an alert from the page becomes a Mac notification") {
        let alerts = FakeAlerts()
        alerts.allowed = "granted"
        let shell = makeShell(url: server.url, alerts: alerts)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "new Notification('Codex answered', { body: 'All done', tag: 'chat-1' }); 1")
        run.expect(await until(3) { alerts.shown == [["Codex answered", "All done", "chat-1"]] }, "the Mac was handed the alert (got \(alerts.shown))")
        shell.window.orderOut(nil)
    }

    await run.test("clicking an alert brings the window back") {
        let alerts = FakeAlerts()
        let shell = makeShell(url: server.url, alerts: alerts)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        shell.window.performClose(nil)
        run.expect(await until(2) { !shell.window.isVisible }, "setup: the window is closed")
        alerts.opened()
        run.expect(await until(2) { shell.window.isVisible }, "the window is back on the screen")
        shell.window.orderOut(nil)
    }

    print("out of sight")

    await run.test("a window you cannot see keeps listening, so answers and alerts still arrive") {
        // macOS puts a page nobody can see to sleep, and a sleeping page hears nothing. A window that was
        // on the screen gets 8 minutes first, too long for a check. So this window is never put on the
        // screen (the page is loaded without showing it): to macOS it is out of sight from the start.
        let address = server.url.appendingPathComponent("listening")
        let shell = makeShell(url: address)
        shell.webView.load(URLRequest(url: address))
        run.expect(await loaded(shell, title: "listening page"), "setup: the page loads")
        run.expect(!shell.window.isVisible, "setup: the window is not on the screen")
        run.expect(await until(5) { await server.ask("listeners") == "1" }, "setup: the page listens to the server")
        // From here the check only talks to the server: asking the page something would wake it up.
        try? await Task.sleep(nanoseconds: 10_000_000_000)
        _ = await server.ask("say?word=hello")
        run.expect(await until(4) { await server.ask("heard") == "hello" }, "the page heard the server within 4 seconds, while out of sight")
    }

    print("signing in")

    await run.test("the window signs itself in with the owner's own secret, and again when the server forgot it") {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("abra-window-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        guard let locked = try? PageServer(lockedHome: home) else { return run.expect(false, "setup: the locked server starts") }
        defer { locked.stop() }
        let shell = makeShell(url: locked.url, pass: home.appendingPathComponent("pass"))
        shell.start()
        run.expect(await until(8) { await text(shell.webView, "document.title") == "test page" }, "the page opens")
        run.expect(shell.webView.url?.path == "/", "the link does not stay in the window (it shows \(shell.webView.url?.path ?? "nothing"))")
        run.expect(await locked.ask("/entered") == "yes", "one link was enough")
        // The window stays signed in: a reload takes no new link.
        shell.reload(nil)
        run.expect(await until(5) { await text(shell.webView, "document.readyState + document.title") == "completetest page" }, "it reloads")
        run.expect(await locked.ask("/entered") == "yes", "with the pass it has")
        // Another secret (a data folder that was put back): the open window is a stranger, and signs itself in again.
        _ = await locked.ask("/new-secret")
        shell.reload(nil)
        run.expect(await until(8) { await locked.ask("/entered") == "yes,yes" }, "it takes a new link by itself")
        run.expect(await until(5) { await text(shell.webView, "document.title") == "test page" }, "and shows the page")
        shell.window.orderOut(nil)
    }

    await run.test("a window that has no secret to sign in with shows what the server says") {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("abra-window-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        guard let locked = try? PageServer(lockedHome: home) else { return run.expect(false, "setup: the locked server starts") }
        defer { locked.stop() }
        let none = makeShell(url: locked.url)
        none.start()
        run.expect(await until(5) { await text(none.webView, "document.title") == "locked page" }, "with no secret it shows the server's own words")
        none.window.orderOut(nil)
    }

    await run.test("the window opens nothing of a program that is not its own copy, not even one that asks the real one for the answer") {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("abra-window-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        guard let locked = try? PageServer(lockedHome: home), let stranger = try? PageServer(asksAt: locked.port) else { return run.expect(false, "setup: the servers start") }
        defer { locked.stop(); stranger.stop() }
        let head = "document.querySelector('h1')?.innerText ?? ''"
        let words = "Something else is on this port"
        let fooled = makeShell(url: stranger.url, pass: home.appendingPathComponent("pass"))
        fooled.start()
        run.expect(await until(8) { await text(fooled.webView, head) == words }, "it says so (it shows \(await text(fooled.webView, "document.body.innerText")))")
        run.expect(await stranger.ask("/asked") == "/api/health", "the stranger heard one question and no page was asked of it (\(await stranger.ask("/asked")))")
        // Another data folder's copy of the app is not this one either.
        let wrong = home.appendingPathComponent("wrong")
        try? String(repeating: "a", count: 64).write(to: wrong, atomically: true, encoding: .utf8)
        let other = makeShell(url: locked.url, pass: wrong)
        other.start()
        run.expect(await until(8) { await text(other.webView, head) == words }, "with another secret too")
        run.expect(await locked.ask("/entered") == "", "and it made no link for it")
        for one in [fooled, other] { one.window.orderOut(nil) }
    }

    await run.test("a stranger that takes the port while the window is open gets no page load, and the window goes on once its own copy is back") {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("abra-window-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        guard let first = try? PageServer(lockedHome: home) else { return run.expect(false, "setup: the locked server starts") }
        let shell = makeShell(url: first.url, pass: home.appendingPathComponent("pass"))
        shell.start()
        run.expect(await until(8) { await text(shell.webView, "document.title") == "test page" }, "the page opens")
        let port = first.port
        first.stop()
        try? await Task.sleep(nanoseconds: 400_000_000)
        guard let stranger = try? PageServer(port: port, asksAt: 1) else { return run.expect(false, "setup: the stranger takes the port") }
        shell.reload(nil)
        run.expect(await until(8) { await text(shell.webView, "document.querySelector('h1')?.innerText ?? ''") == "Something else is on this port" }, "a reload opens nothing of it")
        stranger.stop()
        try? await Task.sleep(nanoseconds: 400_000_000)
        guard let back = try? PageServer(port: port, lockedHome: home) else { return run.expect(false, "setup: the locked server is back") }
        defer { back.stop() }
        shell.reload(nil)
        run.expect(await until(8) { await text(shell.webView, "document.title") == "test page" }, "and its own copy opens again")
        run.expect(await back.ask("/entered") == "yes", "with a new link: the pass from before is not good for this run")
        shell.window.orderOut(nil)
    }

    print("pictures and files")

    await run.test("a file button in the page opens the Mac's file window, and the page gets what you pick") {
        let picker = FakePicker()
        picker.give = [checkFile("picked.txt", "hello")]
        let shell = makeShell(url: server.url, picker: picker)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(await text(shell.webView, "String(document.getElementById('pick').files.length)") == "0", "setup: nothing is picked yet")
        _ = await js(shell.webView, "document.getElementById('pick').click()")
        run.expect(await until(3) { await text(shell.webView, "[...document.getElementById('pick').files].map(f => f.name + ':' + f.size).join()") == "picked.txt:5" }, "the page got the file you picked")
        run.expect(picker.asked == [true], "the Mac's file window was asked for once, for one or more files (not \(picker.asked))")
        shell.window.orderOut(nil)
    }

    await run.test("closing the Mac's file window without picking gives the page nothing") {
        let picker = FakePicker()
        let shell = makeShell(url: server.url, picker: picker)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        _ = await js(shell.webView, "document.getElementById('pick').click()")
        run.expect(await until(3) { picker.asked.count == 1 }, "the Mac's file window was asked for")
        try? await Task.sleep(nanoseconds: 300_000_000)
        run.expect(await text(shell.webView, "String(document.getElementById('pick').files.length)") == "0", "the page got no file")
        shell.window.orderOut(nil)
    }

    await run.test("files dragged in from the Finder reach the page") {
        let shell = makeShell(url: server.url)
        shell.start()
        run.expect(await loaded(shell), "setup: the page loads")
        run.expect(await text(shell.webView, "window.dropped.join()") == "", "setup: nothing is dropped yet")
        let taken = await dropFiles([checkFile("dropped.txt", "hello you"), checkFile("second.md", "# two")], on: shell)
        run.expect(taken, "the window took the drop")
        run.expect(await until(3) { await text(shell.webView, "window.dropped.join()") == "dropped.txt:9,second.md:5" }, "the page got both files, not \"\(await text(shell.webView, "window.dropped.join()"))\"")
        shell.window.orderOut(nil)
    }

    await run.test("a file dropped on a page that does nothing with it does not take the page's place") {
        let shell = makeShell(url: server.url.appendingPathComponent("other"))
        shell.start()
        run.expect(await loaded(shell, title: "other page"), "setup: the page loads")
        _ = await dropFiles([checkFile("stray.html", "<title>stray file</title>")], on: shell)
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        run.expect(await text(shell.webView, "document.title") == "other page", "the page is still there, not \"\(await text(shell.webView, "document.title"))\"")
        run.expect(shell.webView.url?.path == "/other", "the window still shows its own address, not \(shell.webView.url?.absoluteString ?? "nothing")")
        shell.window.orderOut(nil)
    }

    print("keys")

    // MARK: opened straight from the download

    await run.test("an app on the disk image offers to move, one in a folder of yours does not") {
        run.expect(MoveIn.isOnDownload(URL(fileURLWithPath: "/Volumes/abracadabra/abracadabra.app")), "on the disk image")
        run.expect(MoveIn.isOnDownload(URL(fileURLWithPath: "/private/var/folders/x/T/AppTranslocation/1/d/abracadabra.app")), "at the place the Mac gives a fresh download")
        run.expect(!MoveIn.isOnDownload(URL(fileURLWithPath: "/Applications/abracadabra.app")), "not in Applications")
        run.expect(!MoveIn.isOnDownload(URL(fileURLWithPath: "/Users/someone/Applications/abracadabra.app")), "not in your own Applications")
    }

    await run.test("moving in: the app is copied whole, an older copy goes to the Trash, somebody else's app stays") {
        let files = FileManager.default
        let room = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? files.removeItem(at: room) }
        func app(_ place: String, id: String, says: String) throws -> URL {
            let url = room.appendingPathComponent(place)
            try files.createDirectory(at: url.appendingPathComponent("Contents/MacOS"), withIntermediateDirectories: true)
            try files.createDirectory(at: url.appendingPathComponent("Contents/Resources"), withIntermediateDirectories: true)
            try files.copyItem(atPath: "/usr/bin/true", toPath: url.appendingPathComponent("Contents/MacOS/little").path)
            try says.write(to: url.appendingPathComponent("Contents/Resources/says.txt"), atomically: true, encoding: .utf8)
            _ = (["CFBundleIdentifier": id, "CFBundleExecutable": "little", "CFBundlePackageType": "APPL"] as NSDictionary).write(to: url.appendingPathComponent("Contents/Info.plist"), atomically: true)
            let sign = Process()
            sign.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
            sign.arguments = ["--force", "--sign", "-", url.path]
            sign.standardError = FileHandle.nullDevice
            try sign.run()
            sign.waitUntilExit()
            return url
        }
        func says(_ url: URL) -> String { (try? String(contentsOf: url.appendingPathComponent("Contents/Resources/says.txt"), encoding: .utf8)) ?? "nothing" }
        do {
            let new = try app("image/little.app", id: "test.little", says: "new")
            let folder = room.appendingPathComponent("Applications", isDirectory: true)
            var binned: [String] = []
            let bin: (URL) throws -> Void = { binned.append(says($0)); try files.removeItem(at: $0) }
            let first = try MoveIn.move(new, into: folder, trash: bin)
            run.expect(first.lastPathComponent == "little.app" && says(first) == "new", "it is there, whole")
            run.expect(binned.isEmpty, "nothing was thrown away")
            try files.removeItem(at: first)
            _ = try app("Applications/little.app", id: "test.little", says: "old")
            run.expect(says(try MoveIn.move(new, into: folder, trash: bin)) == "new", "the new one took its place")
            run.expect(binned == ["old"], "the old one went to the Trash")
            try files.removeItem(at: first)
            _ = try app("Applications/little.app", id: "test.somebody-else", says: "theirs")
            do { _ = try MoveIn.move(new, into: folder, trash: bin); run.expect(false, "it must not move over another app") } catch { run.expect(says(first) == "theirs", "the other app stays") }
            try files.removeItem(at: first)
            try "changed".write(to: new.appendingPathComponent("Contents/Resources/says.txt"), atomically: true, encoding: .utf8)
            do { _ = try MoveIn.move(new, into: folder, trash: bin); run.expect(false, "a changed app must not move in") } catch { run.expect(!files.fileExists(atPath: first.path), "nothing took its place") }
            run.expect(((try? files.contentsOfDirectory(atPath: folder.path)) ?? ["?"]).isEmpty, "no half copy stays behind")
        } catch { run.expect(false, "it stopped: \(error)") }
    }

    await run.test("after moving in, only the disk image it came from is put away") {
        let files = FileManager.default
        let room = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? files.removeItem(at: room) }
        func volume(_ name: String, id: String, window: Bool) -> URL {
            let url = room.appendingPathComponent(name, isDirectory: true)
            try? files.createDirectory(at: url.appendingPathComponent("little.app/Contents"), withIntermediateDirectories: true)
            _ = (["CFBundleIdentifier": id] as NSDictionary).write(to: url.appendingPathComponent("little.app/Contents/Info.plist"), atomically: true)
            if window {
                try? files.createDirectory(at: url.appendingPathComponent(".background"), withIntermediateDirectories: true)
                try? Data().write(to: url.appendingPathComponent(".background/window.tiff"))
            }
            return url
        }
        let backup = volume("backup", id: "test.little", window: false), other = volume("other", id: "test.other", window: true), ours = volume("ours", id: "test.little", window: true)
        run.expect(MoveIn.download(among: [backup, other, ours], id: "test.little", name: "little.app") == ours, "ours is found")
        run.expect(MoveIn.download(among: [backup, other], id: "test.little", name: "little.app") == nil, "a backup disk and another app's image are left alone")
    }

    await run.test("copy, paste and the other standard keys are wired") {
        let shell = makeShell(url: server.url)
        shell.start()
        let wanted: [(String, Selector, String)] = [
            ("cut", #selector(NSText.cut(_:)), "x"),
            ("copy", #selector(NSText.copy(_:)), "c"),
            ("paste", #selector(NSText.paste(_:)), "v"),
            ("select all", #selector(NSText.selectAll(_:)), "a"),
            ("undo", Selector(("undo:")), "z"),
            ("redo", Selector(("redo:")), "Z"),
            ("close window", #selector(NSWindow.performClose(_:)), "w"),
            ("minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            ("hide", #selector(NSApplication.hide(_:)), "h"),
            ("quit", #selector(NSApplication.terminate(_:)), "q"),
            ("reload", #selector(Shell.reload(_:)), "r"),
        ]
        for (name, action, key) in wanted {
            run.expect(menuItem(action)?.keyEquivalent == key, "\(name) is on Cmd+\(key.uppercased())")
        }
        shell.window.orderOut(nil)
    }

    print("")
    print(run.failed == 0 ? "all \(run.passed) checks passed" : "\(run.failed) of \(run.passed + run.failed) checks FAILED")
    return run.failed == 0 ? 0 : 1
}

/// Keeps a window on this Mac. Whatever its page asks of any other address (a picture, a sound, a script, a
/// frame, a read) is refused before it leaves, the way a picture that is gone does not come. Every stand-in a
/// check uses answers at 127.0.0.1 or at localhost, so a check loses nothing by it, and reads nothing from a
/// real network. Links that open in the browser are not touched: a check notes them and never opens them.
/// `rulesIn`: a folder of the caller's own for the compiled rules (several windows can be open at one moment).
@MainActor
func keepOnThisMac(_ webView: WKWebView, rulesIn folder: URL) async -> Bool {
    // The rules' patterns know no "or": one rule for each kind of address. All is refused, then this Mac is let through.
    let refuse = [#"^https?://"#, #"^wss?://"#]
    let here = [#"^https?://127\\.0\\.0\\.1[:/]"#, #"^https?://localhost[:/]"#, #"^wss?://127\\.0\\.0\\.1[:/]"#, #"^wss?://localhost[:/]"#]
    let rule = { (filter: String, action: String) in #"{"trigger":{"url-filter":"\#(filter)"},"action":{"type":"\#(action)"}}"# }
    let list = "[" + (refuse.map { rule($0, "block") } + here.map { rule($0, "ignore-previous-rules") }).joined(separator: ",") + "]"
    guard let store = WKContentRuleListStore(url: folder),
          let compiled = try? await store.compileContentRuleList(forIdentifier: "this-mac-only", encodedContentRuleList: list) else { return false }
    webView.configuration.userContentController.add(compiled)
    return true
}

/// Not a check: a way to SEE a page inside the window without looking at the screen.
/// It loads the page in an invisible window, runs an optional line of script, and saves a picture.
///   build/shell-tests look ADDRESS OUT.png [WIDTHxHEIGHT] [SCRIPT] [WAIT_MS] [SCRIPT_AFTER_THE_WAIT]
/// PRESS="#brief-open" presses the mouse button on the middle of that part of the page, and lets go;
/// PRESS="800,26" does it at that point (from the left, from the top); "|2" at the end makes it a double press.
/// At the end it says what the page asked of the window ("move", "double click") and how the window looks.
/// INK_IN=".hero h2|.take .body" says, for each of those parts of the page, how much of it is really drawn in
/// the picture: the share of its points that stand out from its most common tone. Words that something lies
/// over, or that were never painted, give 0.
@MainActor
func look(_ args: [String]) async -> Int {
    guard args.count >= 2, let url = URL(string: args[0]) else {
        print("usage: shell-tests look ADDRESS OUT.png [WIDTHxHEIGHT] [SCRIPT] [WAIT_MS] [SCRIPT_AFTER_THE_WAIT]")
        return 2
    }
    let size = args.count > 2 ? args[2].split(separator: "x").compactMap { Double($0) } : []
    let asked = Asked()
    let shell = makeShell(url: url, asked: asked)
    let catcher = """
    window.__errors = [];
    window.addEventListener('error', e => window.__errors.push(String(e.message)));
    window.addEventListener('unhandledrejection', e => window.__errors.push('rejected: ' + String(e.reason)));
    { const original = console.error; console.error = (...a) => { window.__errors.push('console: ' + a.map(String).join(' ')); original.apply(console, a); }; }
    """
    shell.webView.configuration.userContentController.addUserScript(WKUserScript(source: catcher, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    // The window never shows, but the Mac may still count it as in sight: that follows what else is on the screen
    // at that moment, and it changes while a page is open. A page asks about it before it alerts you, counts
    // something as missed or marks a chat as seen, so a check that left the answer to the Mac passed or failed
    // with the screen. Every page is therefore told that it is out of sight, each time it loads. A check that
    // needs the page in front says so itself. What the Mac itself counted is kept apart, and said at the end.
    let outOfSight = """
    { const mac = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
      window.__inSightOfTheMac = () => !mac.call(document);
      Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' }); }
    """
    shell.webView.configuration.userContentController.addUserScript(WKUserScript(source: outOfSight, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    // A check reads nothing from a real network: the window it looks through only reaches this Mac. The rules
    // are compiled into a folder of this look's own, next to its picture, and are gone with it.
    // A look at the real page is the one exception, and has to say so (LOOK_OUTSIDE=1): its feeds show pictures
    // that live at the networks. What the window reaches is said at the end, so a check can hold it to it.
    let reachesOut = ProcessInfo.processInfo.environment["LOOK_OUTSIDE"] == "1"
    let rules = URL(fileURLWithPath: args[1]).deletingLastPathComponent().appendingPathComponent("window-rules-\(ProcessInfo.processInfo.processIdentifier)")
    defer { try? FileManager.default.removeItem(at: rules) }
    if !reachesOut, !(await keepOnThisMac(shell.webView, rulesIn: rules)) {
        print("the window could not be kept on this Mac")
        return 1
    }
    shell.window.setContentSize(NSSize(width: size.first ?? 1180, height: size.last ?? 800))
    shell.start()
    // The page itself, not the empty one a window starts with (that one is "complete" at once). A busy Mac can
    // take seconds to bring a page up: steps that were handed over before it came ran on the empty page, or late.
    let came = await until(30) { await text(shell.webView, "location.href === 'about:blank' ? '' : document.readyState") == "complete" }
    if !came { print("the page did not come within 30 seconds") }
    try? await Task.sleep(nanoseconds: 1_500_000_000)
    if args.count > 3, !args[3].isEmpty {
        // The wait below starts when the page has taken the steps. A page that is busy takes them late, and
        // would otherwise be read before it had its time.
        print("script says: \((await js(shell.webView, args[3], patience: 20)).map { "\($0)" } ?? "nothing")")
    }
    if let press = ProcessInfo.processInfo.environment["PRESS"], !press.isEmpty {
        let parts = press.split(separator: "|").map(String.init)
        let clicks = parts.count > 1 ? Int(parts[1]) ?? 1 : 1
        var spot = parts[0].split(separator: ",").compactMap { Double($0) }
        if spot.count != 2 {
            let find = "(() => { const part = document.querySelector(\(String(reflecting: parts[0]))); if (!part) return []; const box = part.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; })()"
            spot = (await js(shell.webView, find)) as? [Double] ?? []
        }
        if spot.count == 2 {
            let at = NSPoint(x: spot[0], y: shell.window.frame.height - spot[1])
            for count in 1...max(clicks, 1) {
                for kind in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                    if let event = NSEvent.mouseEvent(with: kind, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: shell.window.windowNumber, context: nil, eventNumber: 0, clickCount: count, pressure: kind == .leftMouseDown ? 1 : 0) {
                        // A real press goes through the window, which notes it, and on to the page. A window that
                        // is never shown does not pass presses on reliably, so here the window is told about the
                        // press and the page's view is handed it by hand.
                        (shell.window as? ShellWindow)?.note(event)
                        let target = shell.window.contentView?.superview?.hitTest(at) ?? shell.webView
                        if kind == .leftMouseDown { target.mouseDown(with: event) } else { target.mouseUp(with: event) }
                    }
                }
                try? await Task.sleep(nanoseconds: 60_000_000)
            }
            print("pressed at \(Int(spot[0])), \(Int(spot[1]))")
        } else {
            print("nothing to press: \(parts[0])")
        }
    }
    // DROP=/path/one:/path/two drags those files onto the window, as from the Finder.
    if let drop = ProcessInfo.processInfo.environment["DROP"], !drop.isEmpty {
        let taken = await dropFiles(drop.split(separator: ":").map { URL(fileURLWithPath: String($0)) }, on: shell)
        print("the window took the drop: \(taken)")
    }
    try? await Task.sleep(nanoseconds: (args.count > 4 ? UInt64(args[4]) ?? 0 : 0) * 1_000_000)
    // A second script, for reading what the first one set going (a paste, an upload).
    if args.count > 5, !args[5].isEmpty {
        print("after the wait: \((await js(shell.webView, args[5], patience: 20)).map { "\($0)" } ?? "nothing")")
    }
    print("page errors: \(await text(shell.webView, "JSON.stringify(window.__errors || [])"))")
    print("the Mac counted the window as: \(await text(shell.webView, "window.__inSightOfTheMac() ? 'in sight' : 'out of sight'"))")
    print("the window reaches: \(reachesOut ? "other addresses too" : "this Mac only")")
    let asks = (try? JSONSerialization.data(withJSONObject: asked.of)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    print("the window was asked: \(asks)")
    print("the window looks: \(shell.window.appearance?.name == .darkAqua ? "dark" : shell.window.appearance?.name == .aqua ? "light" : "as the Mac")")
    let picture: NSImage? = await withCheckedContinuation { done in
        shell.webView.takeSnapshot(with: nil) { image, _ in done.resume(returning: image) }
    }
    guard let tiff = picture?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
          let png = bitmap.representation(using: .png, properties: [:]) else {
        print("no picture came back")
        return 1
    }
    try? png.write(to: URL(fileURLWithPath: args[1]))
    for part in (ProcessInfo.processInfo.environment["INK_IN"] ?? "").split(separator: "|").map(String.init) where !part.isEmpty {
        let find = "(() => { const part = document.querySelector(\(String(reflecting: part))); if (!part) return []; const box = part.getBoundingClientRect(); return [box.left, box.top, box.width, box.height, innerWidth]; })()"
        let box = (await js(shell.webView, find)) as? [Double] ?? []
        guard box.count == 5, box[2] > 0, box[3] > 0 else { print("ink in \(part): not on the page"); continue }
        print("ink in \(part): \(String(format: "%.3f", ink(in: bitmap, x: box[0], y: box[1], width: box[2], height: box[3], pageWidth: box[4])))")
    }
    print("saved \(args[1]) (\(bitmap.pixelsWide) x \(bitmap.pixelsHigh))")
    return 0
}

/// How much of a part of the picture is drawn: the share of its points whose tone stands out from the part's
/// most common tone (its background). x, y, width and height are in the page's own measure.
@MainActor
func ink(in bitmap: NSBitmapImageRep, x: Double, y: Double, width: Double, height: Double, pageWidth: Double) -> Double {
    let scale = Double(bitmap.pixelsWide) / pageWidth
    var tones: [Int] = []
    var py = Int(y * scale)
    while py < Int((y + height) * scale) {
        var px = Int(x * scale)
        while px < Int((x + width) * scale) {
            if px >= 0, py >= 0, px < bitmap.pixelsWide, py < bitmap.pixelsHigh, let colour = bitmap.colorAt(x: px, y: py)?.usingColorSpace(.sRGB) {
                // What shows through (no paint at all) counts as the tone of nothing: black.
                let alpha = colour.alphaComponent
                tones.append(Int((0.2126 * colour.redComponent + 0.7152 * colour.greenComponent + 0.0722 * colour.blueComponent) * alpha * 31))
            }
            px += 2
        }
        py += 2
    }
    guard !tones.isEmpty else { return 0 }
    var count: [Int: Int] = [:]
    for tone in tones { count[tone, default: 0] += 1 }
    let common = count.max { $0.value < $1.value }!.key
    return Double(tones.filter { abs($0 - common) >= 6 }.count) / Double(tones.count)
}

@main
@MainActor
enum TestMain {
    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0) // show each line as it happens, also when the output goes to a file
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let arguments = Array(CommandLine.arguments.dropFirst())
        Task { @MainActor in
            let code = arguments.first == "look" ? await look(Array(arguments.dropFirst())) : await runAll()
            exit(Int32(code))
        }
        app.run()
    }
}
