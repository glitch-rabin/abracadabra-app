import AppKit
import AVFoundation
import Speech

/// Speech never travels through the local web server. Each recording owns its
/// recognizer, audio tap, pending permission request and deadlines.
struct DictationProblem: Error {
    let message: String
    let permission: String?

    init(_ message: String, permission: String? = nil) {
        self.message = message
        self.permission = permission
    }
}

enum DictationUpdate {
    case words(String, final: Bool)
    case failure(DictationProblem)
}

@MainActor
protocol DictationInput: AnyObject {
    func prepare(language: String?) async throws
    func start(_ receive: @escaping @MainActor (DictationUpdate) -> Void) throws
    /// Stop the microphone now but accept the recognizer's last result.
    func finish()
    /// Release everything, including any unfinished recognition task.
    func cancel()
}

@MainActor
struct DictationConfig {
    var input: () -> DictationInput
    var foreground: (NSWindow) -> Bool = {
        NSApp.isActive && $0.isKeyWindow && $0.isVisible && !$0.isMiniaturized
    }
    var openPrivacy: (URL) -> Bool = { NSWorkspace.shared.open($0) }
    var permissionLimit: TimeInterval = 90
    var recordingLimit: TimeInterval = 55
    var finalLimit: TimeInterval = 4
}

@MainActor
final class Dictation {
    typealias Reply = [String: Any]
    private final class Session {
        let id: String
        let input: DictationInput
        var reply: CheckedContinuation<Reply, Never>?
        var setup: Task<Void, Never>?
        var timeout: Task<Void, Never>?
        var latest = ""
        var finishing = false

        init(_ id: String, _ input: DictationInput) {
            self.id = id
            self.input = input
        }
    }

    private let config: DictationConfig
    private let foreground: () -> Bool
    private let send: ([String: String]) -> Void
    private var active: Session?

    init(config: DictationConfig, foreground: @escaping () -> Bool, send: @escaping ([String: String]) -> Void) {
        self.config = config
        self.foreground = foreground
        self.send = send
    }

    func handle(_ body: [String: Any], activated: Bool) async -> Reply {
        guard let action = body["action"] as? String, let id = body["id"] as? String,
              id.utf8.count == 36, UUID(uuidString: id) != nil else {
            return ["ok": false, "error": "Invalid dictation request."]
        }
        if action == "cancel" || action == "stop" {
            guard let session = active, session.id == id else {
                return ["ok": false, "error": "That dictation session has ended."]
            }
            if action == "cancel" || session.reply != nil { cancel() }
            else { finish(session) }
            return ["ok": true]
        }
        guard activated, foreground() else {
            return ["ok": false, "error": "Click Dictate in the active Abracadabra window."]
        }
        if action == "settings" {
            let section: String
            switch body["permission"] as? String {
            case "speech": section = "Privacy_SpeechRecognition"
            case "microphone": section = "Privacy_Microphone"
            default: return ["ok": false, "error": "Choose a privacy setting."]
            }
            guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + section),
                  config.openPrivacy(url) else {
                return ["ok": false, "error": "Open Privacy & Security in System Settings."]
            }
            return ["ok": true]
        }
        guard action == "start", active == nil else {
            return ["ok": false, "error": "Finish the current dictation first."]
        }
        let language = body["lang"] as? String
        if body["lang"] != nil && (language?.range(of: "^[a-zA-Z]{2,8}([_-][a-zA-Z0-9]{1,8}){0,5}$", options: .regularExpression) == nil) {
            return ["ok": false, "error": "Choose a supported dictation language."]
        }
        let session = Session(id, config.input())
        active = session
        return await withCheckedContinuation { continuation in
            session.reply = continuation
            arm(session, after: config.permissionLimit) { owner, _ in
                owner.end(problem: DictationProblem("Dictation setup timed out. Check your Mac permissions and try again."))
            }
            session.setup = Task { @MainActor [weak self, weak session] in
                guard let self, let session, self.active === session else { return }
                do {
                    try await session.input.prepare(language: language)
                    // The system permission sheet may briefly own the key window.
                    for _ in 0..<10 where !self.foreground() {
                        try await Task.sleep(nanoseconds: 100_000_000)
                    }
                    guard self.active === session else { return }
                    guard self.foreground() else { return self.cancel() }
                    try session.input.start { [weak self, weak session] update in
                        guard let self, let session, self.active === session else { return }
                        self.receive(update, session)
                    }
                    guard self.active === session else { return }
                    self.arm(session, after: self.config.recordingLimit) { $0.finish($1) }
                    session.reply?.resume(returning: ["ok": true])
                    session.reply = nil
                } catch {
                    guard self.active === session else { return }
                    self.end(problem: error as? DictationProblem ?? DictationProblem("Couldn’t start dictation. Check the input device in Sound settings."))
                }
            }
        }
    }

    private func arm(_ session: Session, after seconds: TimeInterval,
                     _ action: @escaping @MainActor (Dictation, Session) -> Void) {
        session.timeout?.cancel()
        session.timeout = Task { @MainActor [weak self, weak session] in
            do { try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
            catch { return }
            guard let self, let session, self.active === session else { return }
            action(self, session)
        }
    }

    private func receive(_ update: DictationUpdate, _ session: Session) {
        guard foreground() else { return cancel() }
        switch update {
        case .words(let text, let final):
            guard text.utf8.count <= 32_768 else {
                return end(problem: DictationProblem("Try dictating a shorter passage."))
            }
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text != session.latest {
                session.latest = text
                if !final { send(["type": "partial", "id": session.id, "text": text]) }
            }
            if final { end() }
        case .failure(let issue):
            if session.finishing && !session.latest.isEmpty { end() }
            else { end(problem: issue) }
        }
    }

    private func finish(_ session: Session) {
        guard !session.finishing else { return }
        session.finishing = true
        arm(session, after: config.finalLimit) { owner, _ in owner.end() }
        session.input.finish()
    }

    /// Losing focus must stop a real recording, but the Mac's own permission
    /// prompts can take focus during setup, before a microphone is opened.
    func lostFocus() {
        if active?.reply == nil { cancel() }
    }

    func cancel(notify: Bool = true) {
        end(cancelled: true, notify: notify)
    }

    private func end(problem: DictationProblem? = nil, cancelled: Bool = false, notify: Bool = true) {
        guard let session = active else { return }
        active = nil
        session.timeout?.cancel()
        session.setup?.cancel()
        session.input.cancel()
        if let reply = session.reply {
            var response: Reply = ["ok": false, "error": problem?.message ?? "Dictation cancelled."]
            if let permission = problem?.permission { response["permission"] = permission }
            session.reply = nil
            reply.resume(returning: response)
            return
        }
        guard notify else { return }
        if !cancelled, foreground() {
            if let issue = problem {
                var detail = ["type": "error", "id": session.id, "error": issue.message]
                detail["permission"] = issue.permission
                send(detail)
            } else if session.latest.isEmpty {
                send(["type": "error", "id": session.id, "error": "No speech detected. Check your microphone and try again."])
            } else {
                send(["type": "final", "id": session.id, "text": session.latest])
            }
        }
        send(["type": "end", "id": session.id])
    }
}

/// The render callback must never wait on the main thread. Only teardown can
/// race with append, so a late buffer is dropped instead of being queued.
private final class AudioFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    init(_ request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }
    func append(_ buffer: AVAudioPCMBuffer) {
        guard lock.try() else { return }
        defer { lock.unlock() }
        request?.append(buffer)
    }
    func close() {
        lock.lock()
        let pending = request
        request = nil
        lock.unlock()
        pending?.endAudio()
    }
}

@MainActor
final class MacSpeechInput: DictationInput {
    private var recognizer: SFSpeechRecognizer?
    private var recognition: SFSpeechRecognitionTask?
    private var engine: AVAudioEngine?
    private var feed: AudioFeed?
    private var change: NSObjectProtocol?

    func prepare(language: String?) async throws {
        let locale = language.map { Locale(identifier: $0) } ?? Locale.current
        guard let recognizer = SFSpeechRecognizer(locale: locale),
              recognizer.locale.language.languageCode == locale.language.languageCode,
              recognizer.supportsOnDeviceRecognition else {
            throw DictationProblem("On-device speech is unavailable for this language. Check Dictation languages in System Settings → Keyboard.")
        }
        self.recognizer = recognizer
        var speech = SFSpeechRecognizer.authorizationStatus()
        if speech == .notDetermined {
            speech = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
            }
        }
        try Task.checkCancellation()
        guard speech == .authorized else {
            throw DictationProblem("Allow Abracadabra in System Settings → Privacy & Security → Speech Recognition.", permission: "speech")
        }
        var microphone = AVCaptureDevice.authorizationStatus(for: .audio)
        if microphone == .notDetermined {
            _ = await AVCaptureDevice.requestAccess(for: .audio)
            microphone = AVCaptureDevice.authorizationStatus(for: .audio)
        }
        try Task.checkCancellation()
        guard microphone == .authorized else {
            throw DictationProblem("Allow Abracadabra in System Settings → Privacy & Security → Microphone.", permission: "microphone")
        }
    }

    func start(_ receive: @escaping @MainActor (DictationUpdate) -> Void) throws {
        guard let recognizer, recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
            throw DictationProblem("On-device dictation isn’t ready. Check Dictation in System Settings → Keyboard.")
        }
        guard AVCaptureDevice.default(for: .audio) != nil else {
            throw DictationProblem("No microphone found. Connect a microphone and try again.")
        }
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.channelCount > 0, format.sampleRate.isFinite, format.sampleRate > 0 else {
            throw DictationProblem("No microphone input. Select a device in System Settings → Sound → Input.")
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        let feed = AudioFeed(request)
        self.feed = feed
        self.engine = engine
        input.installTap(onBus: 0, bufferSize: 1024, format: nil) { @Sendable buffer, _ in
            feed.append(buffer)
        }
        change = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in
            DispatchQueue.main.async {
                receive(.failure(DictationProblem("Audio input changed. Check your microphone and try again.")))
            }
        }
        recognizer.queue = .main
        recognition = recognizer.recognitionTask(with: request) { result, error in
            DispatchQueue.main.async {
                if let result { receive(.words(result.bestTranscription.formattedString, final: result.isFinal)) }
                if error != nil { receive(.failure(DictationProblem("Couldn’t recognize speech on this Mac. Check your microphone and dictation language."))) }
            }
        }
        engine.prepare()
        try engine.start()
    }

    private func stopAudio() {
        if let change { NotificationCenter.default.removeObserver(change) }
        change = nil
        guard let engine else { return }
        self.engine = nil
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        feed?.close()
        feed = nil
    }

    func finish() {
        stopAudio()
        recognition?.finish()
    }

    func cancel() {
        stopAudio()
        recognition?.cancel()
        recognition = nil
        recognizer = nil
    }
}
