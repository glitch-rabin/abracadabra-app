import Foundation

// The server the downloaded app carries inside itself. The window starts it, is told where the page is, and lets go
// of it when you quit. The app from a clone does not use this: there the server is started by the Mac at login
// (scripts/install-mac.sh), and it goes on when the window is gone.
//
// It is started with a pipe as its input, and nothing is ever written there. When this app ends, however that
// happens, the Mac closes the pipe, and the server takes that as its sign to stop (bin/in-app.mjs).

@MainActor
final class OwnServer {
    enum Said {
        case ready(page: URL, pass: URL)
        case failed(String)
    }

    private struct Line: Decodable {
        var url: String?
        var pass: String?
        var error: String?
    }

    private let program: URL
    private let arguments: [String]
    private var process: Process?
    private var input: Pipe?

    init(program: URL, arguments: [String]) {
        self.program = program
        self.arguments = arguments
    }

    var isRunning: Bool { process?.isRunning ?? false }

    /// Start it and wait for its one line: where the page is, or why it cannot start.
    func start(within seconds: TimeInterval) async -> Said {
        stop(waiting: 0)
        let process = Process()
        let input = Pipe()
        let output = Pipe()
        process.executableURL = program
        process.arguments = arguments
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice // it keeps a log of its own, in your data folder
        do { try process.run() } catch { return .failed("It could not be started: \(error.localizedDescription)") }
        self.process = process
        self.input = input
        // Reading waits, so it is not done here. It ends with the first line, or when the program does.
        let reader = output.fileHandleForReading
        let timer = Task { [weak process] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled { process?.terminate() } // that ends the reading too
        }
        let line = await Task.detached { () -> Data in
            var got = Data()
            while true {
                let chunk = reader.availableData
                if chunk.isEmpty { return got }
                got.append(chunk)
                if let end = got.firstIndex(of: 10) { return got[..<end] }
            }
        }.value
        timer.cancel()
        guard let said = try? JSONDecoder().decode(Line.self, from: line) else { return .failed("It ended before it was ready.") }
        if let url = said.url.flatMap(URL.init(string:)), let pass = said.pass, ["127.0.0.1", "localhost"].contains(url.host ?? "") {
            return .ready(page: url, pass: URL(fileURLWithPath: pass))
        }
        return .failed(said.error ?? "It ended before it was ready.")
    }

    /// Let go of it, and give it a moment to stop its agents and write down what it knows. Opening the app again
    /// right away then finds none that is still on its way out.
    func stop(waiting seconds: TimeInterval = 4) {
        guard let process else { return }
        try? input?.fileHandleForWriting.close()
        self.process = nil
        input = nil
        let deadline = Date().addingTimeInterval(seconds)
        while process.isRunning, Date() < deadline { usleep(50_000) }
    }
}
