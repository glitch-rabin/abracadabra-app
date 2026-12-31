import AppKit
import CryptoKit
import WebKit

// The abracadabra window: one real Mac window that shows the abracadabra page.
// The page itself comes from the local server (server/index.mjs). This file only
// owns the window around it: opening, closing, coming back, links, and the menu.

/// Desktop alerts, as the Mac does them. The app uses the real thing (Alerts.swift); the checks use a stand-in.
@MainActor
protocol Alerts: AnyObject {
    /// "granted", "denied" or "default" (not asked yet): the same words a web page uses.
    func state() async -> String
    /// Asks you once, with the Mac's own question, and returns the answer.
    func ask() async -> String
    func show(title: String, body: String, tag: String)
    /// Called when you click an alert.
    var opened: () -> Void { get set }
}

/// What the window needs to know. The app reads these from its Info.plist; the checks pass their own.
@MainActor
struct ShellConfig {
    var name = "abracadabra"
    /// The page to show.
    var url: URL
    /// The file only you can read that the server's passes are made from (server/pass.mjs). The window signs itself
    /// in with it: it makes a link that works once. Before it opens a page it also asks whoever answers there to show
    /// that it holds the same secret, so another program on the port gets nothing. nil: the page just opens.
    var pass: URL?
    /// A shell command that starts abracadabra when the page cannot be reached. Empty: none.
    var start = ""
    /// The server this app carries inside itself and starts by itself (OwnServer.swift). It says where the page is,
    /// so `url` and `pass` are filled in then. nil: the server is somebody else's to run.
    var server: OwnServer?
    /// How long to keep trying after running that command.
    var waitForStart: TimeInterval = 20
    var store: WKWebsiteDataStore = .default()
    /// The name the window's size and place are remembered under. nil: not remembered.
    var remember: String? = "main"
    /// Desktop alerts. nil: the page gets none.
    var alerts: Alerts?
    /// Only the installed app supplies microphone input. Test windows default to none.
    var dictation: DictationConfig?
    /// Where links to other sites go.
    var openOutside: (URL) -> Void = { NSWorkspace.shared.open($0) }
    /// The interactive macOS picker. It hands back only the region or window the user selected.
    var captureReference: @MainActor () async throws -> Data? = {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("reference.png")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-i", "-x", "-t", "png", file.path]
        process.standardError = FileHandle.nullDevice
        let status: Int32 = try await withCheckedThrowingContinuation { continuation in
            process.terminationHandler = { finished in continuation.resume(returning: finished.terminationStatus) }
            do { try process.run() } catch { continuation.resume(throwing: error) }
        }
        guard status == 0, FileManager.default.fileExists(atPath: file.path) else { return nil }
        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0, size <= 24_000_000 else {
            throw NSError(domain: "StudioCapture", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose a smaller area to capture."])
        }
        return try Data(contentsOf: file)
    }
    /// The Mac's own "choose a file" window, for a file button in the page (the paperclip).
    /// It gets: may you pick several, the window to show it on, and where the answer goes (nil: you closed it).
    var chooseFiles: @MainActor (Bool, NSWindow, @escaping @MainActor ([URL]?) -> Void) -> Void = { many, window, done in
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = many
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { answer in done(answer == .OK ? panel.urls : nil) }
    }
    /// Moves the window with the pointer, from the press that started it. The checks pass a stand-in.
    var moveWindow: @MainActor (NSWindow, NSEvent) -> Void = { window, press in window.performDrag(with: press) }
    /// What a double click on a title bar does on this Mac (zoom, minimize or nothing). The checks pass a stand-in.
    var titleBarDoubleClick: @MainActor (NSWindow) -> Void = { window in
        // The Mac keeps your choice (System Settings, Desktop & Dock) under this name.
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window.performMiniaturize(nil)
        case "None": break
        default: window.performZoom(nil)
        }
    }
    /// Is the mouse button still held down? The checks pass a stand-in.
    var pressIsHeld: @MainActor () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }
}

/// The one window. It remembers the last press of the mouse button: the page runs under the title bar,
/// so it is the page that asks the window to follow the pointer, and the window needs the press to do it.
final class ShellWindow: NSWindow {
    private(set) var lastPress: NSEvent?
    private var lastActivation: TimeInterval?
    private var dictationShortcut = false

    func takeCaptureGesture(dictation: Bool = false) -> Bool {
        guard let time = lastActivation, ProcessInfo.processInfo.systemUptime - time < 3,
              !dictationShortcut || dictation else { return false }
        lastActivation = nil
        return true
    }

    /// Every real press comes through here on its way to the page.
    override func sendEvent(_ event: NSEvent) {
        note(event)
        super.sendEvent(event)
    }

    /// Remembers a press. (A check that hands the page a press by hand tells the window here.)
    func note(_ event: NSEvent) {
        if event.type == .leftMouseDown { lastPress = event }
        if event.type == .leftMouseUp || (event.type == .keyDown && [36, 49, 76].contains(event.keyCode)) {
            lastActivation = event.timestamp
            dictationShortcut = false
        } else if event.type == .keyDown, !event.isARepeat, event.keyCode == 2,
                  event.modifierFlags.intersection([.option, .shift, .control, .command]) == [.option, .shift] {
            lastActivation = event.timestamp
            dictationShortcut = true
        }
    }
}

@MainActor
final class Shell: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private(set) var config: ShellConfig
    let window: NSWindow
    let webView: WKWebView
    /// The Mac's own see-through material, under the page. Where the page paints nothing, the desktop shows through it.
    private let sheet = NSVisualEffectView()

    private let probe = URLSession(configuration: .ephemeral)
    private var waiting: Task<Void, Never>?
    private var noteLoad: WKNavigation?
    private var showingNote = false
    private var capturing = false
    private var dictation: Dictation?
    private var dictationDocument = false
    private var watches: [NSKeyValueObservation] = []
    private var fullScreenWatches: [NSObjectProtocol] = []

    init(config: ShellConfig) {
        self.config = config
        let settings = WKWebViewConfiguration()
        settings.websiteDataStore = config.store
        // The page keeps running while you cannot see the window: behind other windows, minimized, closed.
        // Left alone, macOS puts such a page to sleep after 8 minutes. A sleeping page gets no answers,
        // shows no alerts and does not find the server again, until you look at the window.
        settings.preferences.inactiveSchedulingPolicy = .none
        webView = WKWebView(frame: .zero, configuration: settings)
        // The page runs under the title bar, up to the top edge of the window.
        window = ShellWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        super.init()

        window.title = config.name
        window.isReleasedWhenClosed = false // closing only takes it off the screen: the page stays loaded
        window.tabbingMode = .disallowed
        window.minSize = NSSize(width: 420, height: 480)

        // The title bar has no colour, title or line of its own: what you see there is the page.
        // An empty tool bar makes it as tall as in other Mac apps, which puts the window's three
        // buttons a little further in: there the page keeps room for them, inside its list.
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        window.toolbar = NSToolbar(identifier: "room-for-the-window-buttons")
        window.toolbarStyle = .unified

        // Under the page lies the Mac's own see-through material. The page has no backing of its own,
        // so where it paints nothing (its list) the desktop shows through, blurred by the Mac.
        sheet.material = .sidebar
        sheet.blendingMode = .behindWindow
        sheet.state = .followsWindowActiveState
        window.contentView = sheet
        webView.frame = sheet.bounds
        webView.autoresizingMask = [.width, .height]
        sheet.addSubview(webView)
        webView.setValue(false, forKey: "drawsBackground")

        window.center()
        if let name = config.remember { window.setFrameAutosaveName(name) }

        webView.navigationDelegate = self
        webView.uiDelegate = self

        // The page is told that it runs in the Mac window, and where the window's three buttons sit.
        let page = webView.configuration.userContentController
        page.addUserScript(WKUserScript(source: forThePage(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        page.addScriptMessageHandler(self, contentWorld: .page, name: "shell")
        if let voice = config.dictation {
            dictation = Dictation(config: voice, foreground: { [weak self] in
                guard let self else { return false }
                return self.dictationPage && voice.foreground(self.window)
            }, send: { [weak self] detail in
                guard let self, self.dictationPage else { return }
                // Structured arguments keep arbitrary speech out of the JavaScript source.
                self.webView.callAsyncJavaScript(
                    "window.dispatchEvent(new CustomEvent('abra-dictation', {detail}))",
                    arguments: ["detail": detail], in: nil, in: .page, completionHandler: nil)
            })
            page.addScriptMessageHandler(self, contentWorld: .page, name: "dictation")
            for name in [NSWindow.willCloseNotification, NSWindow.willMiniaturizeNotification, NSWindow.didResignKeyNotification] {
                fullScreenWatches.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated {
                        if name == NSWindow.didResignKeyNotification { self?.dictation?.lostFocus() }
                        else { self?.dictation?.cancel() }
                    }
                })
            }
            for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
                fullScreenWatches.append(NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.dictation?.cancel() }
                })
            }
        }
        for (name, on) in [(NSWindow.didEnterFullScreenNotification, true), (NSWindow.didExitFullScreenNotification, false)] {
            fullScreenWatches.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.tellFullScreen(on) }
            })
        }

        // Answers you have not seen yet show as a number on the Dock icon.
        watches.append(webView.observe(\.title, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated { NSApp.dockTile.badgeLabel = self?.missed(in: view.title ?? "") }
        })

        if let alerts = config.alerts {
            page.addUserScript(WKUserScript(source: Shell.alertsForThePage, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            page.addScriptMessageHandler(self, contentWorld: .page, name: "alerts")
            alerts.opened = { [weak self] in self?.show() }
        }
    }

    /// Shows the window and loads the page. Called once, when the app has launched.
    func start() {
        NSApp.mainMenu = menu()
        show()
        load()
    }

    /// Brings the one window back: from closed, from minimized, or from behind other windows.
    func show() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    /// Loads the page fresh. On one of our own notes ("not running") it tries the real page again.
    @objc func reload(_ sender: Any?) {
        if showingNote { load() } else { webView.reload() }
    }

    // MARK: the app

    func applicationDidFinishLaunching(_ notification: Notification) {
        start()
    }

    func applicationWillResignActive(_ notification: Notification) { dictation?.lostFocus() }
    func applicationWillHide(_ notification: Notification) { dictation?.cancel() }
    func applicationWillTerminate(_ notification: Notification) {
        dictation?.cancel(notify: false)
        config.server?.stop()
    }

    /// Opening the app while it is already running (the Dock, Spotlight, Finder) lands here.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return false
    }

    // MARK: loading, and starting abracadabra when it is not running

    private func load() {
        // Its own server says where the page is. Until it did, there is no page to load.
        if config.server != nil, config.pass == nil { return startAndWait() }
        webView.load(URLRequest(url: config.url))
    }

    // MARK: signing in

    private var signIns = 0 // tries in a row that did not end with the page

    private static func hex(_ bytes: some Sequence<UInt8>) -> String { bytes.map { String(format: "%02x", $0) }.joined() }
    private static func word() -> String { hex((0..<16).map { _ in UInt8.random(in: .min ... .max) }) }

    /// The secret in the file, or nil when there is none to read.
    private static func secret(in file: URL?) -> String? {
        guard let file, let kept = try? String(contentsOf: file, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
              kept.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else { return nil }
        return kept
    }

    /// `words` marked with the secret: madeFrom() in server/pass.mjs.
    private static func mark(_ words: [String], secret: String) -> String {
        hex(HMAC<SHA256>.authenticationCode(for: Data(words.joined(separator: "\u{0}").utf8), using: SymmetricKey(data: Data(secret.utf8))))
    }

    /// The address that opens the app as you: when it was made, a word used once, and the proof of both and of the
    /// port, made with the secret of your data folder. The same as launchLink() in server/pass.mjs.
    static func launchLink(to url: URL, secret: String) -> URL? {
        let at = String(Int64((Date().timeIntervalSince1970 * 1000).rounded()), radix: 36)
        let once = word()
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        parts?.path = "/enter/\(at).\(once).\(mark(["enter", String(url.port ?? 80), at, once, "/"], secret: secret))"
        parts?.query = nil
        parts?.fragment = nil
        return parts?.url
    }

    private enum Answers { case ours, other, nothing }

    /// Is it your own copy of the app that answers there? It is asked a word, and only a server that holds your data
    /// folder's secret can answer it, for its own port. The same as whoRuns() in server/pass.mjs.
    private func whoRuns() async -> Answers {
        let word = Shell.word()
        var parts = URLComponents(url: config.url, resolvingAgainstBaseURL: false)
        parts?.path = "/api/health"
        parts?.query = "word=\(word)"
        guard let address = parts?.url else { return .nothing }
        var request = URLRequest(url: address)
        request.timeoutInterval = 5
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, _) = try? await probe.data(for: request) else { return .nothing }
        guard let secret = Shell.secret(in: config.pass),
              let said = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let proof = said["proof"] as? String,
              proof == Shell.mark(["health", String(config.url.port ?? 80), word], secret: secret) else { return .other }
        return .ours
    }

    /// May the window open a page of its own address now? Asked each time: the server may have gone since the last
    /// page, and another program may have taken its port.
    private func opens() async -> Bool {
        if config.server != nil, config.pass == nil {
            DispatchQueue.main.async { [weak self] in self?.startAndWait() }
            return false
        }
        guard config.pass != nil else { return true }
        let answers = await whoRuns()
        if answers == .ours { return true }
        // After this load was let go of, or letting it go would take the note with it.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if answers == .nothing { return self.startAndWait() }
            self.note(title: "Something else is on this port", detail: "It is not your copy of \(self.config.name), so this window does not open it. Quit that program, then try again.", again: true)
        }
        return false
    }

    /// The server did not know this window (a new window, a new secret, a pass that ran out). It opens itself again
    /// with a fresh link. If that does not help twice in a row, the server's own page stays and says what does.
    private func signIn() -> Bool {
        guard signIns < 2, let secret = Shell.secret(in: config.pass),
              let link = Shell.launchLink(to: config.url, secret: secret) else { return false }
        signIns += 1
        // After this answer was let go of, or letting it go would take the new load with it.
        DispatchQueue.main.async { [weak self] in self?.webView.load(URLRequest(url: link)) }
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        guard response.isForMainFrame, let answer = response.response as? HTTPURLResponse, let url = answer.url, isOwn(url) else { return .allow }
        guard answer.statusCode == 401, answer.value(forHTTPHeaderField: "X-Abracadabra") == "locked" else {
            if answer.statusCode == 200 { signIns = 0 }
            return .allow
        }
        return signIn() ? .cancel : .allow
    }

    private func isOwn(_ url: URL) -> Bool {
        url.scheme == config.url.scheme && url.host == config.url.host && url.port == config.url.port
    }

    /// Never expose speech on a helper, generated document or another local port.
    private var dictationPage: Bool {
        dictationDocument && isDictationURL(webView.url)
    }

    private func isDictationURL(_ location: URL?) -> Bool {
        guard let url = location, isOwn(url) else { return false }
        return ["http", "https"].contains(url.scheme ?? "") &&
            ["127.0.0.1", "localhost", "[::1]"].contains(url.host ?? "") &&
            ["", "/", "/index.html", "/classic/index.html"].contains(url.path)
    }

    private func startAndWait() {
        guard waiting == nil else { return }
        note(title: "Starting \(config.name)…", detail: "One moment.")
        if let server = config.server {
            waiting = Task { @MainActor [weak self] in
                guard let self else { return }
                let said = await server.start(within: self.config.waitForStart)
                self.waiting = nil
                switch said {
                case .ready(let page, let pass):
                    self.config.url = page
                    self.config.pass = pass
                    self.load()
                case .failed(let why):
                    self.config.pass = nil
                    self.note(title: "\(self.config.name) could not start", detail: why, again: true)
                }
            }
            return
        }
        run(config.start)
        waiting = Task { @MainActor [weak self] in
            guard let self else { return }
            let deadline = Date().addingTimeInterval(self.config.waitForStart)
            while Date() < deadline {
                if await self.reachable() {
                    self.waiting = nil
                    self.load()
                    return
                }
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            self.waiting = nil
            self.note(title: "\(self.config.name) is not running", detail: "It did not start by itself.", again: true)
        }
    }

    private func reachable() async -> Bool {
        var request = URLRequest(url: config.url)
        request.timeoutInterval = 1.5
        request.cachePolicy = .reloadIgnoringLocalCacheData
        return (try? await probe.data(for: request)) != nil
    }

    private func run(_ command: String) {
        guard !command.isEmpty else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", command]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try? process.run()
    }

    /// A plain page of our own, for the moments the real page is not there yet.
    private func note(title: String, detail: String, again: Bool = false) {
        let button = again ? "<a id=\"again\" href=\"\(config.url.absoluteString)\">Try again</a>" : ""
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><title>\(config.name)</title>
        <meta name="color-scheme" content="light dark">
        <style>
          html { height: 100%; background: #fff7e6; color: #171921; font: 16px/1.5 -apple-system, system-ui, sans-serif; }
          @media (prefers-color-scheme: dark) { html { background: #171921; color: #fff7e6; } }
          body { min-height: 100%; margin: 0; display: grid; place-items: center; text-align: center; }
          h1 { font-size: 20px; font-weight: 600; margin: 0 0 6px; }
          p { margin: 0 0 22px; opacity: 0.7; }
          a { display: inline-block; padding: 10px 20px; border-radius: 999px; background: #ffdc58; color: #171921; font-weight: 600; text-decoration: none; }
        </style></head>
        <body><main><h1>\(title)</h1><p>\(detail)</p>\(button)</main></body></html>
        """
        noteLoad = webView.loadHTMLString(html, baseURL: nil) // a page of no address: it is nobody's
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        dictationDocument = false
        dictation?.cancel(notify: false)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        showingNote = navigation === noteLoad
        dictationDocument = !showingNote && isDictationURL(webView.url)
        if window.styleMask.contains(.fullScreen) { tellFullScreen(true) }
    }

    /// The page's own process died (rare). Without this the window would stay blank.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        dictation?.cancel(notify: false)
        reload(nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let problem = error as NSError
        // Only "could not reach it" counts. A load that was replaced by a newer one is not a failure.
        // (Nor is one the window itself let go of, to sign in: that comes from another domain.)
        guard problem.domain == NSURLErrorDomain, problem.code != NSURLErrorCancelled else { return }
        startAndWait()
    }

    // MARK: links

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .allow }
        let asksForNewWindow = action.targetFrame == nil
        if isOwn(url) {
            if asksForNewWindow {
                webView.load(action.request) // there is only one window: show it here
                return .cancel
            }
            guard action.targetFrame?.isMainFrame == true else { return .allow }
            return await opens() ? .allow : .cancel
        }
        if url.absoluteString == "about:blank", action.targetFrame?.isMainFrame == true { return .allow } // our own note
        if let frame = action.targetFrame, !frame.isMainFrame { return .allow } // something embedded in the page
        if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") { config.openOutside(url) }
        return .cancel
    }

    /// A script in the page asked for a new window. There is only one window, so it goes the same way as a link.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if isOwn(url) {
            webView.load(action.request)
        } else if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            config.openOutside(url)
        }
        return nil
    }

    // MARK: pictures and files

    /// A file button in the page (the paperclip) was clicked. A web page cannot show the Mac's
    /// "choose a file" window by itself, so the window does it and hands the page what you picked.
    /// Pasting a picture and dropping a file need nothing here: the page gets those directly.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        config.chooseFiles(parameters.allowsMultipleSelection, window, completionHandler)
    }

    // MARK: answers you missed, and alerts

    /// The page puts the number of answers you have not seen in front of its title: "(3) chat | abracadabra".
    private func missed(in title: String) -> String? {
        guard title.hasPrefix("("), let end = title.firstIndex(of: ")") else { return nil }
        let number = title[title.index(after: title.startIndex)..<end]
        return !number.isEmpty && number.allSatisfy(\.isNumber) ? String(number) : nil
    }

    /// Gives the page the web's usual way to send alerts (Notification), but backed by the Mac's own notifications.
    private static let alertsForThePage = """
    (() => {
      const mac = window.webkit.messageHandlers.alerts;
      let permission = "default";
      const learn = (answer) => (permission = answer);
      mac.postMessage({ kind: "state" }).then(learn, () => {});
      class MacAlert {
        static get permission() { return permission; }
        static requestPermission(done) {
          const asked = mac.postMessage({ kind: "ask" }).then(learn, () => "denied");
          if (typeof done === "function") asked.then(done);
          return asked;
        }
        constructor(title, options = {}) {
          mac.postMessage({ kind: "show", title: String(title), body: String(options.body || ""), tag: String(options.tag || "") });
        }
        close() {}
      }
      Object.defineProperty(window, "Notification", { value: MacAlert, configurable: true, writable: true });
    })();
    """

    // MARK: the page under the title bar

    /// Runs in every page before anything else: says that the page is in the Mac window, and where the
    /// window's three buttons end and how far their middle is from the top, so the page can keep room for them.
    private func forThePage() -> String {
        window.layoutIfNeeded()
        var right = 0, mid = 0
        if let zoom = window.standardWindowButton(.zoomButton) {
            let box = zoom.convert(zoom.bounds, to: nil)
            right = Int(box.maxX.rounded())
            mid = Int((window.frame.height - box.midY).rounded())
        }
        return """
        (() => {
          const root = document.documentElement;
          root.dataset.shell = "mac";
          root.dataset.studioCapture = "available";
          root.style.setProperty("--lights-right", "\(right)px");
          root.style.setProperty("--lights-mid", "\(mid)px");
        })();
        """
    }

    /// In full screen the window's buttons are gone: the page hears it and keeps no room for them.
    private func tellFullScreen(_ on: Bool) {
        webView.evaluateJavaScript(on ? "document.documentElement.dataset.fullscreen = 'true'" : "delete document.documentElement.dataset.fullscreen") { _, _ in }
    }

    /// The page asks the window for one of three things. The page runs under the title bar, so a press on
    /// its top strip lands in the page: the page says "drag", and the window follows the pointer.
    private func window(asks: [String: Any]) -> (Any?, String?) {
        switch asks["kind"] as? String {
        case "drag", "zoom":
            // Only right after a real press of the mouse button, so a page cannot move the window on its own.
            guard let press = (window as? ShellWindow)?.lastPress, ProcessInfo.processInfo.systemUptime - press.timestamp < 1.5 else { return (false, nil) }
            if asks["kind"] as? String == "zoom" {
                config.titleBarDoubleClick(window)
            } else {
                guard config.pressIsHeld() else { return (false, nil) } // let go already: a click, not a drag
                config.moveWindow(window, press)
            }
            return (true, nil)
        case "theme":
            // The page can be set to light or dark by itself. The window's own parts (the material under the list) follow.
            switch asks["theme"] as? String {
            case "light": window.appearance = NSAppearance(named: .aqua)
            case "dark": window.appearance = NSAppearance(named: .darkAqua)
            default: window.appearance = nil
            }
            return (true, nil)
        default:
            return (nil, "not understood")
        }
    }

    /// The page asking the window for something, asking about alerts, or sending one. Only our own page is listened to.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let from = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              from.protocol == config.url.scheme, from.host == config.url.host, from.port == config.url.port ?? 0,
              let asks = message.body as? [String: Any] else { return (nil, "not allowed") }
        if message.name == "dictation" {
            guard let dictation, dictationPage, message.webView === webView else { return (nil, "not allowed") }
            let needsPress = ["start", "settings"].contains(asks["action"] as? String ?? "")
            let activated = needsPress && (window as? ShellWindow)?.takeCaptureGesture(dictation: true) == true
            return (await dictation.handle(asks, activated: activated), nil)
        }
        if message.name == "shell" {
            if asks["kind"] as? String == "captureReference" {
                guard !capturing, (window as? ShellWindow)?.takeCaptureGesture() == true else {
                    return (nil, "Select Capture a reference in the Studio window.")
                }
                capturing = true
                window.orderOut(nil)
                defer {
                    capturing = false
                    NSApp.activate(ignoringOtherApps: true)
                    show()
                }
                do {
                    guard let image = try await config.captureReference() else { return (NSNull(), nil) }
                    return (image.base64EncodedString(), nil)
                } catch { return (nil, error.localizedDescription) }
            }
            return window(asks: asks)
        }
        guard let alerts = config.alerts else { return (nil, "not allowed") }
        switch asks["kind"] as? String {
        case "state":
            return (await alerts.state(), nil)
        case "ask":
            return (await alerts.ask(), nil)
        case "show":
            alerts.show(title: asks["title"] as? String ?? "", body: asks["body"] as? String ?? "", tag: asks["tag"] as? String ?? "")
            return (true, nil)
        default:
            return (nil, "not understood")
        }
    }

    // MARK: the menu

    private func menu() -> NSMenu {
        let bar = NSMenu()

        func section(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            item.submenu = menu
            bar.addItem(item)
            return menu
        }

        func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String = "", _ mask: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mask
            item.target = target
        }

        let app = section(config.name)
        add(app, "About \(config.name)", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator())
        add(app, "Hide \(config.name)", #selector(NSApplication.hide(_:)), "h")
        add(app, "Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option])
        add(app, "Show All", #selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator())
        add(app, "Quit \(config.name)", #selector(NSApplication.terminate(_:)), "q")

        let edit = section("Edit")
        add(edit, "Undo", Selector(("undo:")), "z")
        add(edit, "Redo", Selector(("redo:")), "Z")
        edit.addItem(.separator())
        add(edit, "Cut", #selector(NSText.cut(_:)), "x")
        add(edit, "Copy", #selector(NSText.copy(_:)), "c")
        add(edit, "Paste", #selector(NSText.paste(_:)), "v")
        add(edit, "Select All", #selector(NSText.selectAll(_:)), "a")

        let view = section("View")
        add(view, "Reload", #selector(reload(_:)), "r", target: self)

        let windows = section("Window")
        add(windows, "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")
        add(windows, "Zoom", #selector(NSWindow.performZoom(_:)))
        windows.addItem(.separator())
        add(windows, "Close", #selector(NSWindow.performClose(_:)), "w")
        NSApp.windowsMenu = windows

        return bar
    }
}
