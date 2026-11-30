import AppKit
import Darwin
import Foundation
import Security
import UniformTypeIdentifiers
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var loadingOverlay: NSView!
    private var spinner: NSProgressIndicator!

    private var serverProcess: Process?
    private var serverPort: UInt16 = 0
    private var nativeToken: String = ""
    private var stagingDir: URL!
    private var stderrData = Data()
    private let stderrLock = NSLock()

    private var pageLoaded = false
    private var pendingOpenURLs: [URL] = []

    // MARK: - App Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        nativeToken = Self.generateToken()
        stagingDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("AuraLensStudio-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(
            at: stagingDir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )

        setupMainMenu()
        setupWindowAndWebView()
        startBackendAndLoad()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            let pid = proc.processIdentifier
            proc.terminate()
            let deadline = Date().addingTimeInterval(0.8)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning && pid > 0 {
                Darwin.kill(pid, SIGKILL)
            }
        }
        if let dir = stagingDir {
            try? FileManager.default.removeItem(at: dir)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        openMediaURLs(urls)
    }

    // MARK: - Native Menu Bar

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(withTitle: "About AuraLens Studio", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide AuraLens Studio", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit AuraLens Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // File Menu
        let fileItem = NSMenuItem()
        mainMenu.addItem(fileItem)
        let fileMenu = NSMenu(title: "File")
        fileItem.submenu = fileMenu
        let openItem = fileMenu.addItem(withTitle: "Open Media...", action: #selector(openMediaFromMenu(_:)), keyEquivalent: "o")
        openItem.target = self
        fileMenu.addItem(NSMenuItem.separator())
        fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        // Edit Menu
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // View Menu
        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewItem.submenu = viewMenu
        let reloadItem = viewMenu.addItem(withTitle: "Reload", action: #selector(reloadWebView(_:)), keyEquivalent: "r")
        reloadItem.target = self
        viewMenu.addItem(NSMenuItem.separator())
        let zoomIn = viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "=")
        zoomIn.target = self
        let zoomOut = viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut(_:)), keyEquivalent: "-")
        zoomOut.target = self
        let zoomReset = viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom(_:)), keyEquivalent: "0")
        zoomReset.target = self
        viewMenu.addItem(NSMenuItem.separator())
        let fullScreen = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]

        // Window Menu
        let winItem = NSMenuItem()
        mainMenu.addItem(winItem)
        let winMenu = NSMenu(title: "Window")
        winItem.submenu = winMenu
        winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winMenu.addItem(NSMenuItem.separator())
        winMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = winMenu
    }

    // MARK: - Window & WKWebView

    private func setupWindowAndWebView() {
        let initialRect = NSRect(x: 0, y: 0, width: 1360, height: 880)
        window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "AuraLens Studio"
        window.titleVisibility = .visible
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.minSize = NSSize(width: 1080, height: 740)
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("AuraLensStudioMainWindow")

        let contentController = WKUserContentController()
        contentController.add(self, name: "nativeBridge")

        let bridgeScriptSource = """
        window.__AURALENS_NATIVE__ = {
          token: "\(nativeToken)",
          platform: "macos"
        };
        """
        let userScript = WKUserScript(
            source: bridgeScriptSource,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        contentController.addUserScript(userScript)

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let rootView = NSVisualEffectView(frame: initialRect)
        rootView.blendingMode = .behindWindow
        rootView.material = .underWindowBackground
        rootView.state = .active
        rootView.autoresizingMask = [.width, .height]
        rootView.wantsLayer = true

        webView = WKWebView(frame: rootView.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        rootView.addSubview(webView)

        loadingOverlay = NSView(frame: rootView.bounds)
        loadingOverlay.autoresizingMask = [.width, .height]

        spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .regular
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimation(nil)

        let statusLabel = NSTextField(labelWithString: "Starting AuraLens Studio...")
        statusLabel.font = NSFont.systemFont(ofSize: 15, weight: .medium)
        statusLabel.textColor = NSColor(white: 0.94, alpha: 1.0)
        statusLabel.translatesAutoresizingMaskIntoConstraints = false

        let innerContent = NSView(frame: NSRect(x: 0, y: 0, width: 280, height: 112))
        innerContent.autoresizingMask = [.width, .height]
        innerContent.addSubview(spinner)
        innerContent.addSubview(statusLabel)
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: innerContent.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: innerContent.centerYAnchor, constant: -14),
            statusLabel.centerXAnchor.constraint(equalTo: innerContent.centerXAnchor),
            statusLabel.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 12)
        ])

        let capsuleView: NSView
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: NSRect(x: 0, y: 0, width: 280, height: 112))
            glass.style = .regular
            glass.cornerRadius = 26
            glass.contentView = innerContent
            capsuleView = glass
        } else {
            let effect = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 280, height: 112))
            effect.material = .hudWindow
            effect.blendingMode = .withinWindow
            effect.state = .active
            effect.wantsLayer = true
            effect.layer?.cornerRadius = 26
            effect.layer?.masksToBounds = true
            effect.addSubview(innerContent)
            capsuleView = effect
        }
        capsuleView.translatesAutoresizingMaskIntoConstraints = false
        loadingOverlay.addSubview(capsuleView)
        NSLayoutConstraint.activate([
            capsuleView.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            capsuleView.centerYAnchor.constraint(equalTo: loadingOverlay.centerYAnchor),
            capsuleView.widthAnchor.constraint(equalToConstant: 280),
            capsuleView.heightAnchor.constraint(equalToConstant: 112)
        ])

        rootView.addSubview(loadingOverlay)
        window.contentView = rootView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: - Embedded Backend Lifecycle

    private func startBackendAndLoad() {
        guard let pythonPath = Self.locatePython3() else {
            showFatalStartupAlert(
                title: "Python 3 Required",
                message: "AuraLens Studio could not locate a working Python 3 interpreter on this Mac. Install Xcode Command Line Tools or Homebrew Python 3 and reopen the app."
            )
            return
        }

        guard let backendDir = Bundle.main.resourceURL?.appendingPathComponent("backend", isDirectory: true),
              FileManager.default.fileExists(atPath: backendDir.appendingPathComponent("server.py").path) else {
            showFatalStartupAlert(
                title: "Missing Backend Bundle",
                message: "The embedded AuraLens Studio backend resources could not be found inside the app bundle."
            )
            return
        }

        let port = Self.findFreePort()
        guard port > 0 else {
            showFatalStartupAlert(
                title: "Network Error",
                message: "Could not bind a free localhost port for the AuraLens Studio engine."
            )
            return
        }
        serverPort = port

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: pythonPath)
        proc.currentDirectoryURL = backendDir
        proc.arguments = [
            "-u", "server.py",
            "--host", "127.0.0.1",
            "--port", String(port),
            "--no-browser",
            "--native-token", nativeToken,
            "--staging-dir", stagingDir.path
        ]

        var env = ProcessInfo.processInfo.environment
        let currentPath = env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + currentPath
        env["PYTHONUNBUFFERED"] = "1"
        proc.environment = env

        let errPipe = Pipe()
        proc.standardError = errPipe
        proc.standardOutput = FileHandle.nullDevice
        errPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty, let self = self else { return }
            self.stderrLock.lock()
            self.stderrData.append(chunk)
            if self.stderrData.count > 8192 {
                self.stderrData = self.stderrData.suffix(4096)
            }
            self.stderrLock.unlock()
        }

        do {
            try proc.run()
        } catch {
            showFatalStartupAlert(
                title: "Engine Launch Failed",
                message: "Failed to launch Python backend: \(error.localizedDescription)"
            )
            return
        }
        serverProcess = proc

        let healthURL = URL(string: "http://127.0.0.1:\(port)/api/health")!
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let deadline = Date().addingTimeInterval(10.0)
            let sessionConfig = URLSessionConfiguration.ephemeral
            sessionConfig.timeoutIntervalForRequest = 0.5
            let session = URLSession(configuration: sessionConfig)

            while Date() < deadline {
                if !proc.isRunning {
                    break
                }
                let sem = DispatchSemaphore(value: 0)
                var healthy = false
                let task = session.dataTask(with: healthURL) { _, response, _ in
                    if let http = response as? HTTPURLResponse, http.statusCode == 200 {
                        healthy = true
                    }
                    sem.signal()
                }
                task.resume()
                _ = sem.wait(timeout: .now() + 0.6)

                if healthy {
                    DispatchQueue.main.async {
                        let appURL = URL(string: "http://127.0.0.1:\(port)/")!
                        self.webView.load(URLRequest(url: appURL))
                    }
                    return
                }
                Thread.sleep(forTimeInterval: 0.08)
            }

            DispatchQueue.main.async {
                self.stderrLock.lock()
                let errText = String(data: self.stderrData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                self.stderrLock.unlock()
                let tail = String(errText.suffix(600))
                let detail = tail.isEmpty ? "The local processing server did not respond within 10 seconds." : tail
                self.showFatalStartupAlert(
                    title: "AuraLens Studio Engine Error",
                    message: detail
                )
            }
        }
    }

    private func showFatalStartupAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: - Menu Actions

    @objc private func openMediaFromMenu(_ sender: Any?) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.allowedContentTypes = Self.supportedMediaTypes
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK else { return }
            self?.openMediaURLs(panel.urls)
        }
    }

    @objc private func reloadWebView(_ sender: Any?) {
        webView.reload()
    }

    @objc private func zoomIn(_ sender: Any?) {
        webView.pageZoom = min(2.0, webView.pageZoom + 0.1)
    }

    @objc private func zoomOut(_ sender: Any?) {
        webView.pageZoom = max(0.6, webView.pageZoom - 0.1)
    }

    @objc private func resetZoom(_ sender: Any?) {
        webView.pageZoom = 1.0
    }

    // MARK: - Dock Drop & Open Media

    private func openMediaURLs(_ urls: [URL]) {
        let existingFiles = urls.filter { $0.isFileURL && FileManager.default.fileExists(atPath: $0.path) }
        guard !existingFiles.isEmpty else { return }

        if !pageLoaded || serverPort == 0 {
            pendingOpenURLs.append(contentsOf: existingFiles)
            return
        }

        guard let endpoint = URL(string: "http://127.0.0.1:\(serverPort)/api/native-register-open") else { return }
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(nativeToken, forHTTPHeaderField: "X-AuraLens-Token")
        let payload = ["paths": existingFiles.map { $0.path }]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            guard let self = self,
                  let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let files = obj["files"] as? [[String: Any]], !files.isEmpty,
                  let filesData = try? JSONSerialization.data(withJSONObject: files),
                  let filesJSON = String(data: filesData, encoding: .utf8) else {
                return
            }

            DispatchQueue.main.async {
                self.webView.evaluateJavaScript("window.__openNativeFiles && window.__openNativeFiles(\(filesJSON));", completionHandler: nil)
            }
        }.resume()
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        if loadingOverlay.superview != nil {
            spinner.stopAnimation(nil)
            loadingOverlay.removeFromSuperview()
        }
        if !pendingOpenURLs.isEmpty {
            let queued = pendingOpenURLs
            pendingOpenURLs.removeAll()
            openMediaURLs(queued)
        }
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = Self.supportedMediaTypes
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    @available(macOS 12.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        if origin.host == "127.0.0.1" || origin.host == "localhost" {
            decisionHandler(.grant)
        } else {
            decisionHandler(.prompt)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "AuraLens Studio"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "AuraLens Studio"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nativeBridge",
              let body = message.body as? [String: Any],
              let action = body["action"] as? String,
              let stagedId = body["stagedId"] as? String else {
            return
        }

        let requestedFilename = (body["filename"] as? String) ?? "AuraLens-Export.bin"

        guard Self.isValidStagedId(stagedId) else {
            notifyActionResult(["action": action, "status": "error", "error": "Invalid staged file identifier."])
            return
        }

        let stagedURL = stagingDir.appendingPathComponent(stagedId)
        guard FileManager.default.fileExists(atPath: stagedURL.path) else {
            notifyActionResult(["action": action, "status": "error", "error": "Staged file no longer exists."])
            return
        }

        switch action {
        case "saveFile":
            handleSaveFile(stagedURL: stagedURL, filename: Self.sanitizeFilename(requestedFilename))
        case "airDropFile":
            handleAirDropFile(stagedURL: stagedURL, filename: Self.sanitizeFilename(requestedFilename))
        default:
            try? FileManager.default.removeItem(at: stagedURL)
            notifyActionResult(["action": action, "status": "error", "error": "Unsupported bridge action."])
        }
    }

    private func handleSaveFile(stagedURL: URL, filename: String) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = filename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.canCreateDirectories = true

        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self = self else { return }
            defer { try? FileManager.default.removeItem(at: stagedURL) }

            guard response == .OK, let destURL = panel.url else {
                self.notifyActionResult(["action": "saveFile", "status": "cancelled"])
                return
            }

            do {
                if FileManager.default.fileExists(atPath: destURL.path) {
                    try FileManager.default.removeItem(at: destURL)
                }
                try FileManager.default.moveItem(at: stagedURL, to: destURL)
                self.notifyActionResult([
                    "action": "saveFile",
                    "status": "ok",
                    "filename": destURL.lastPathComponent
                ])
            } catch {
                self.notifyActionResult([
                    "action": "saveFile",
                    "status": "error",
                    "error": error.localizedDescription
                ])
            }
        }
    }

    private func handleAirDropFile(stagedURL: URL, filename: String) {
        let shareFolder = stagingDir
            .appendingPathComponent("share", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let shareURL = shareFolder.appendingPathComponent(filename)

        do {
            try FileManager.default.createDirectory(at: shareFolder, withIntermediateDirectories: true)
            if FileManager.default.fileExists(atPath: shareURL.path) {
                try FileManager.default.removeItem(at: shareURL)
            }
            try FileManager.default.moveItem(at: stagedURL, to: shareURL)

            if let airDrop = NSSharingService(named: .sendViaAirDrop),
               airDrop.canPerform(withItems: [shareURL]) {
                airDrop.perform(withItems: [shareURL])
                notifyActionResult([
                    "action": "airDropFile",
                    "status": "ok",
                    "filename": filename
                ])
            } else if let view = window.contentView {
                let picker = NSSharingServicePicker(items: [shareURL])
                let anchor = NSRect(x: view.bounds.midX - 10, y: 80, width: 20, height: 20)
                picker.show(relativeTo: anchor, of: view, preferredEdge: .minY)
                notifyActionResult([
                    "action": "airDropFile",
                    "status": "ok",
                    "filename": filename
                ])
            } else {
                notifyActionResult([
                    "action": "airDropFile",
                    "status": "error",
                    "error": "AirDrop service is unavailable on this Mac."
                ])
            }
        } catch {
            try? FileManager.default.removeItem(at: stagedURL)
            notifyActionResult([
                "action": "airDropFile",
                "status": "error",
                "error": error.localizedDescription
            ])
        }
    }

    private func notifyActionResult(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript("window.__onNativeActionResult && window.__onNativeActionResult(\(json));", completionHandler: nil)
        }
    }

    // MARK: - Helpers

    private static var supportedMediaTypes: [UTType] {
        var types: [UTType] = [.jpeg, .png, .heic, .quickTimeMovie, .mpeg4Movie, .movie, .image]
        if let heif = UTType(filenameExtension: "heif") {
            types.append(heif)
        }
        return types
    }

    private static func isValidStagedId(_ id: String) -> Bool {
        id.range(of: "^[0-9a-f]+\\.bin$", options: .regularExpression) != nil
    }

    private static func sanitizeFilename(_ name: String) -> String {
        let base = URL(fileURLWithPath: name).lastPathComponent
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "..", with: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return base.isEmpty ? "AuraLens-Export.bin" : base
    }

    private static func generateToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    private static func findFreePort() -> UInt16 {
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return 0 }
        defer { Darwin.close(fd) }

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")

        let bindResult = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindResult == 0 else { return 0 }

        var boundAddr = sockaddr_in()
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let nameResult = withUnsafeMutablePointer(to: &boundAddr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.getsockname(fd, $0, &len)
            }
        }
        guard nameResult == 0 else { return 0 }
        return UInt16(bigEndian: boundAddr.sin_port)
    }

    private static func locatePython3() -> String? {
        var candidates: [String] = []
        if let bundled = Bundle.main.resourceURL?.appendingPathComponent("python/bin/python3").path {
            candidates.append(bundled)
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3",
            "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
            "/Applications/Xcode.app/Contents/Developer/usr/bin/python3",
            "/Library/Developer/CommandLineTools/usr/bin/python3"
        ])

        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return path
        }

        // Only allow /usr/bin/python3 stub if Xcode/CLT is configured so macOS won't pop up an install prompt
        if FileManager.default.isExecutableFile(atPath: "/usr/bin/python3") && hasDeveloperToolsInstalled() {
            return "/usr/bin/python3"
        }
        return nil
    }

    private static func hasDeveloperToolsInstalled() -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
        proc.arguments = ["-p"]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            proc.waitUntilExit()
            return proc.terminationStatus == 0
        } catch {
            return false
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
