import AppKit

// The abracadabra app: it starts the one window (Shell.swift). What the window shows comes
// from the app's Info.plist, which mac/build.sh writes: AbracadabraURL, AbracadabraStart and AbracadabraPass.
// The downloaded app (mac/release.sh) has AbracadabraCarriesServer: its server is inside it, and it starts that.

@main
@MainActor
enum AppMain {
    static func main() {
        let info = Bundle.main.infoDictionary ?? [:]
        guard let address = info["AbracadabraURL"] as? String, let url = URL(string: address) else {
            fatalError("This app has no page address (AbracadabraURL). Build it with mac/build.sh.")
        }

        // Keep what you type exactly as typed, the way a browser does: no auto-correct,
        // no curly quotes, no long dashes. Misspelled words still get a red underline.
        UserDefaults.standard.register(defaults: [
            "WebAutomaticSpellingCorrectionEnabled": false,
            "WebAutomaticQuoteSubstitutionEnabled": false,
            "WebAutomaticDashSubstitutionEnabled": false,
            "WebContinuousSpellCheckingEnabled": true,
        ])

        var config = ShellConfig(url: url)
        config.name = info["CFBundleName"] as? String ?? config.name
        config.start = info["AbracadabraStart"] as? String ?? ""
        if let file = info["AbracadabraPass"] as? String, !file.isEmpty { config.pass = URL(fileURLWithPath: file) }
        if info["AbracadabraCarriesServer"] as? Bool == true, let inside = Bundle.main.resourceURL {
            config.server = OwnServer(
                program: Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node"),
                arguments: [inside.appendingPathComponent("app/bin/in-app.mjs").path])
            if CommandLine.arguments.contains("--moved") { Task { await MoveIn.putAway() } } else { MoveIn.offer(name: config.name) }
            config.waitForStart = 45 // the first start on a new Mac is a slow one: every file is checked once
        }
        config.alerts = SystemAlerts()
        config.dictation = DictationConfig(input: { MacSpeechInput() })

        let shell = Shell(config: config)
        let app = NSApplication.shared
        app.delegate = shell
        withExtendedLifetime(shell) { app.run() } // the app only holds the window loosely
    }
}
