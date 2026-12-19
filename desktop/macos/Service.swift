import Foundation

@MainActor
final class LocalService {
    private let process = Process()
    private let control = Pipe()
    private let output = Pipe()
    private var header = Data()
    private var stopping = false
    private var timeout: Timer?
    private(set) var origin = ""
    private(set) var ready = false
    var started: (() -> Void)?
    var failed: ((String) -> Void)?

    static var dataURL: URL? {
        #if AIXUE_TEST
        return ProcessInfo.processInfo.environment["AI_XUE_DATA_HOME"].map { URL(fileURLWithPath:$0,isDirectory:true) }
        #else
        guard let support = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first else { return nil }
        #if AIXUE_SAMPLE
        guard let version = Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String else { return nil }
        return support.appendingPathComponent("AI Xue Samples",isDirectory:true).appendingPathComponent(version,isDirectory:true)
        #else
        return support.appendingPathComponent("AI Xue",isDirectory:true)
        #endif
        #endif
    }

    #if AIXUE_SAMPLE
    // Publish a complete first-run copy; never re-seed a workspace the student has opened.
    private func installExample(_ source: URL, in destination: URL) throws {
        let files = FileManager.default
        if files.fileExists(atPath:destination.path) { return }
        let parent = destination.deletingLastPathComponent()
        try files.createDirectory(at:parent,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let staging = parent.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try files.copyItem(at:source,to:staging)
        defer { try? files.removeItem(at:staging) }
        try files.moveItem(at:staging,to:destination)
    }
    #endif

    func launch() {
        guard let base = Bundle.main.resourceURL else { return fail("找不到应用资源。") }
        process.executableURL = base.appendingPathComponent("service/ai-xue-service")
        process.currentDirectoryURL = base
        process.standardInput = control
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        // A GUI application should not inherit an unrelated source checkout's data paths.
        var env = ProcessInfo.processInfo.environment
        for key in ["STUDY_VAULT","STUDY_CONFIG_DIR","PYTHONPATH","PYTHONHOME"] { env.removeValue(forKey:key) }
        #if AIXUE_SAMPLE
        guard let sample = Self.dataURL else { return fail("无法创建独立体验目录。") }
        do { try installExample(base.appendingPathComponent("sample",isDirectory:true), in:sample) }
        catch { return fail("无法准备体验资料，请检查本机可用空间及文件权限。") }
        env["AI_XUE_DATA_HOME"] = sample.path
        #elseif !AIXUE_TEST
        env.removeValue(forKey:"AI_XUE_DATA_HOME")
        #endif
        process.environment = env
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline:.now()+0.1) {
                guard let self, !self.stopping else { return }
                self.fail("本地服务已退出，请重新打开 AI 学。")
            }
        }
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let bytes = handle.availableData
            if bytes.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.receive(bytes) }
        }
        do { try process.run() }
        catch { return fail("无法启动本地服务，请检查安装是否完整。") }
        timeout = Timer.scheduledTimer(withTimeInterval:35, repeats:false) { [weak self] _ in
            MainActor.assumeIsolated { self?.fail("本地服务启动超时，请重新打开 AI 学。") }
        }
    }

    private func receive(_ bytes: Data) {
        if stopping || !origin.isEmpty { return }
        header.append(bytes)
        guard header.count <= 32 else { return fail("本地服务返回了无效地址。") }
        guard let i = header.firstIndex(of:10) else { return }
        output.fileHandleForReading.readabilityHandler = nil
        let value = String(decoding:header[..<i],as:UTF8.self)
        if value == "busy" { return fail("资料目录已在另一个 AI 学窗口中打开。") }
        guard let port = UInt16(value), port > 1023 else { return fail("本地服务未能启动。") }
        origin = "http://127.0.0.1:\(port)"
        let url = URL(string:origin + "/api/health")!
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 8
        let session = URLSession(configuration:configuration)
        session.dataTask(with:url) { [weak self] data, response, _ in
            let info = data.flatMap { try? JSONSerialization.jsonObject(with:$0) } as? [String:Any]
            let valid = (response as? HTTPURLResponse)?.statusCode == 200 && response?.url == url &&
                        info?["app"] as? String == "ai-xue" && info?["ready"] as? Bool == true
            DispatchQueue.main.async {
                guard let self, !self.stopping else { return }
                guard valid else { return self.fail("本地服务未通过启动检查。") }
                self.timeout?.invalidate()
                self.ready = true
                self.started?()
            }
        }.resume()
        session.finishTasksAndInvalidate()
    }

    private func fail(_ message: String) {
        guard !stopping else { return }
        stop()
        failed?(message)
    }

    func stop() {
        guard !stopping else { return }
        stopping = true
        ready = false
        timeout?.invalidate()
        output.fileHandleForReading.readabilityHandler = nil
        try? control.fileHandleForWriting.close()
        let deadline = Date().addingTimeInterval(4)
        while process.isRunning && Date() < deadline { Thread.sleep(forTimeInterval:0.04) }
        if process.isRunning {
            process.terminate()
            let limit = Date().addingTimeInterval(1)
            while process.isRunning && Date() < limit { Thread.sleep(forTimeInterval:0.04) }
            if process.isRunning { kill(process.processIdentifier,SIGKILL) }
        }
    }
}
