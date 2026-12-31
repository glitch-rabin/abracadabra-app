import AppKit
import Security

// Opened straight from the download, without dragging it to Applications first: the app offers to move itself there,
// opens again from its new place, and puts the disk image away. Only the downloaded app does this (App.swift).

@MainActor
enum MoveIn {
    struct Stopped: Error { let why: String }

    /// Does this app run off the disk image? The Mac shows a fresh download at a place of its own ("AppTranslocation").
    static func isOnDownload(_ app: URL) -> Bool {
        let path = app.resolvingSymlinksInPath().path
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    /// The Applications folder this person may write in: the Mac's, or their own.
    static func home() -> URL {
        let files = FileManager.default
        let everyone = URL(fileURLWithPath: "/Applications", isDirectory: true)
        return files.isWritableFile(atPath: everyone.path) ? everyone : files.homeDirectoryForCurrentUser.appendingPathComponent("Applications", isDirectory: true)
    }

    /// Copies the app into the folder and says where it is now. An older copy of the same app goes to the Trash. Any
    /// other app with that name stays: then nothing is moved. The new copy is checked before it takes its place.
    static func move(_ app: URL, into folder: URL, trash: (URL) throws -> Void = { try FileManager.default.trashItem(at: $0, resultingItemURL: nil) }) throws -> URL {
        let files = FileManager.default
        let place = folder.appendingPathComponent(app.lastPathComponent)
        if files.fileExists(atPath: place.path) {
            guard let id = Bundle(url: app)?.bundleIdentifier, identifier(at: place) == id else {
                throw Stopped(why: "Another app with this name is in your Applications folder already. It was left as it is.")
            }
            if NSWorkspace.shared.runningApplications.contains(where: { $0.bundleURL?.standardizedFileURL == place.standardizedFileURL }) {
                throw Stopped(why: "An older copy is open. Quit it, then try again.")
            }
        }
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        let fresh = folder.appendingPathComponent(".\(UUID().uuidString).app")
        defer { try? files.removeItem(at: fresh) } // nothing is there once it has moved
        // The Mac has asked about the download and checked it by now: that is how this runs. The copy is not a download
        // again, or it would be shown at a place of its own once more.
        let copy = Process()
        copy.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        copy.arguments = ["--noqtn", app.path, fresh.path]
        try copy.run()
        copy.waitUntilExit()
        guard copy.terminationStatus == 0, isWhole(fresh) else { throw Stopped(why: "The copy did not come out right. Drag the app to your Applications folder yourself.") }
        if files.fileExists(atPath: place.path) { try trash(place) }
        try files.moveItem(at: fresh, to: place)
        return place
    }

    /// Read from the file, not from what the Mac remembers of an app that was there before.
    private static func identifier(at app: URL) -> String? {
        NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist"))?["CFBundleIdentifier"] as? String
    }

    /// Is every file in it the one that was signed?
    private static func isWhole(_ app: URL) -> Bool {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code else { return false }
        return SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate), nil) == errSecSuccess
    }

    static func question(name: String) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = "Move \(name) to Applications?"
        alert.informativeText = "You opened it straight from the download. Moved, it stays on your Mac, and you find it in Spotlight."
        alert.addButton(withTitle: "Move and Open")
        alert.addButton(withTitle: "Not Now")
        return alert
    }

    /// Asks, moves, and opens the moved app. Comes back only when this copy should go on.
    static func offer(name: String) {
        let app = Bundle.main.bundleURL
        guard isOnDownload(app) else { return }
        NSApplication.shared.setActivationPolicy(.regular)
        NSApplication.shared.activate(ignoringOtherApps: true)
        guard question(name: name).runModal() == .alertFirstButtonReturn else { return }
        do {
            let place = try move(app, into: home())
            let open = Process()
            open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            open.arguments = ["-n", place.path, "--args", "--moved"]
            try open.run()
            open.waitUntilExit()
            if open.terminationStatus == 0 { exit(0) }
            throw Stopped(why: "It is in your Applications folder now. Open it from there.")
        } catch {
            let alert = NSAlert()
            alert.messageText = "\(name) was not moved"
            if let stopped = error as? Stopped { alert.informativeText = stopped.why } else { alert.informativeText = error.localizedDescription }
            alert.runModal()
        }
    }

    /// The disk image this app came from, if it is still open: the volume that holds the same app and our window.
    static func download(among volumes: [URL], id: String?, name: String) -> URL? {
        guard let id else { return nil }
        return volumes.first { volume in
            FileManager.default.fileExists(atPath: volume.appendingPathComponent(".background/window.tiff").path)
                && identifier(at: volume.appendingPathComponent(name)) == id
        }
    }

    /// Puts it away. The copy that was opened first needs a moment to be gone, so it is tried a few times.
    static func putAway() async {
        for _ in 0..<8 {
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            let volumes = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil) ?? []
            guard let image = download(among: volumes, id: Bundle.main.bundleIdentifier, name: Bundle.main.bundleURL.lastPathComponent) else { return }
            if (try? NSWorkspace.shared.unmountAndEjectDevice(at: image)) != nil { return }
        }
    }
}
