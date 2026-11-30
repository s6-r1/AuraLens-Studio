import Foundation
import AVFoundation
import CoreMedia

let args = CommandLine.arguments
guard args.count >= 3 else {
    print("Usage: spatial_muxer <input.mov> <output.mov> [model] [audioMixDefault]")
    exit(1)
}

let inURL = URL(fileURLWithPath: args[1])
let outURL = URL(fileURLWithPath: args[2])
let modelName = args.count > 3 ? args[3] : "iPhone 17 Pro Max"
let defaultMode = args.count > 4 ? args[4] : "In-Frame"

let asset = AVURLAsset(url: inURL)
let semaphore = DispatchSemaphore(value: 0)

Task {
    do {
        let duration = try await asset.load(.duration)
        let vTracks = try await asset.loadTracks(withMediaType: .video)
        let aTracks = try await asset.loadTracks(withMediaType: .audio)

        let durationSeconds = max(0.1, CMTimeGetSeconds(duration))
        let sampleRate: Double = 48000.0
        let totalSampleFrames = Int(durationSeconds * sampleRate)

        // Read stereo audio if available
        var stereoSamples: [(Int16, Int16)] = []
        if let aTrack = aTracks.first {
            let reader = try AVAssetReader(asset: asset)
            let outSettings: [String: Any] = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: 48000,
                AVNumberOfChannelsKey: 2,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsNonInterleaved: false
            ]
            let trackOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: outSettings)
            reader.add(trackOut)
            if reader.startReading() {
                while let sbuf = trackOut.copyNextSampleBuffer() {
                    let numSamples = CMSampleBufferGetNumSamples(sbuf)
                    if numSamples > 0, let blockBuffer = CMSampleBufferGetDataBuffer(sbuf) {
                        var length = 0
                        var dataPointer: UnsafeMutablePointer<Int8>?
                        CMBlockBufferGetDataPointer(blockBuffer, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &dataPointer)
                        if let dp = dataPointer {
                            let int16Ptr = dp.withMemoryRebound(to: Int16.self, capacity: length / 2) { $0 }
                            let count = length / 4
                            for i in 0..<count {
                                stereoSamples.append((int16Ptr[i * 2], int16Ptr[i * 2 + 1]))
                            }
                        }
                    }
                }
            }
        }

        // Build 4-channel ambisonic PCM (ambiX format: W, Y, Z, X)
        let numFrames = stereoSamples.isEmpty ? totalSampleFrames : stereoSamples.count
        var pcmData = Data(capacity: numFrames * 8)

        for i in 0..<numFrames {
            var left: Double = 0
            var right: Double = 0
            if i < stereoSamples.count {
                left = Double(stereoSamples[i].0)
                right = Double(stereoSamples[i].1)
            }
            // First Order Ambisonics (ambiX / ACN-SN3D):
            // W = omnidirectional: (L + R) * 0.7071
            // Y = side (left-right): (L - R) * 0.7071
            // Z = elevation: 0
            // X = front-back: (L + R) * 0.5
            let w = Int16(clamping: Int(round((left + right) * 0.7071 / 2.0)))
            let y = Int16(clamping: Int(round((left - right) * 0.7071 / 2.0)))
            let z: Int16 = 0
            let x = Int16(clamping: Int(round((left + right) * 0.5 / 2.0)))

            var frame = [w, y, z, x]
            frame.withUnsafeBufferPointer { ptr in
                pcmData.append(ptr)
            }
        }

        // Write WAV header
        let tempWavURL = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("spatial_\(UUID().uuidString).wav")
        let tempApacURL = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("spatial_\(UUID().uuidString).mp4")

        var wavFile = Data()
        wavFile.append("RIFF".data(using: .ascii)!)
        var chunkSize = UInt32(36 + pcmData.count).littleEndian
        withUnsafePointer(to: &chunkSize) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        wavFile.append("WAVEfmt ".data(using: .ascii)!)
        var subchunk1Size = UInt32(16).littleEndian
        withUnsafePointer(to: &subchunk1Size) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var audioFormat = UInt16(1).littleEndian
        withUnsafePointer(to: &audioFormat) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var numChannels = UInt16(4).littleEndian
        withUnsafePointer(to: &numChannels) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var sRate = UInt32(48000).littleEndian
        withUnsafePointer(to: &sRate) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var byteRate = UInt32(48000 * 4 * 2).littleEndian
        withUnsafePointer(to: &byteRate) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var blockAlign = UInt16(4 * 2).littleEndian
        withUnsafePointer(to: &blockAlign) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        var bitsPerSample = UInt16(16).littleEndian
        withUnsafePointer(to: &bitsPerSample) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        wavFile.append("data".data(using: .ascii)!)
        var dataSize = UInt32(pcmData.count).littleEndian
        withUnsafePointer(to: &dataSize) { wavFile.append(UnsafeBufferPointer(start: $0, count: 1)) }
        wavFile.append(pcmData)

        try wavFile.write(to: tempWavURL)

        // Encode 4-channel APAC using macOS afconvert
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/afconvert")
        proc.arguments = ["-f", "mp4f", "-d", "apac", "-c", "4", tempWavURL.path, tempApacURL.path]
        try proc.run()
        proc.waitUntilExit()

        guard proc.terminationStatus == 0 else {
            print("afconvert failed with code \(proc.terminationStatus)")
            semaphore.signal()
            return
        }

        // Mux with AVMutableComposition
        let apacAsset = AVURLAsset(url: tempApacURL)
        let apacDuration = try await apacAsset.load(.duration)
        let apacTracks = try await apacAsset.loadTracks(withMediaType: .audio)

        let comp = AVMutableComposition()
        let maxDuration = CMTimeCompare(duration, apacDuration) <= 0 ? duration : apacDuration

        if let vt = vTracks.first {
            let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
            try cv?.insertTimeRange(CMTimeRange(start: .zero, duration: maxDuration), of: vt, at: .zero)
        }

        // Track 1: Original stereo audio (fallback)
        if let at = aTracks.first {
            let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
            try ca?.insertTimeRange(CMTimeRange(start: .zero, duration: maxDuration), of: at, at: .zero)
        }

        // Track 2: Spatial APAC audio
        if let st = apacTracks.first {
            let cs = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
            try cs?.insertTimeRange(CMTimeRange(start: .zero, duration: maxDuration), of: st, at: .zero)
        }

        if FileManager.default.fileExists(atPath: outURL.path) {
            try? FileManager.default.removeItem(at: outURL)
        }

        guard let export = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else {
            print("Failed to create export session")
            semaphore.signal()
            return
        }

        export.outputURL = outURL
        export.outputFileType = .mov

        let mModel = AVMutableMetadataItem()
        mModel.keySpace = .quickTimeMetadata
        mModel.key = "com.apple.quicktime.model" as (NSCopying & NSObjectProtocol)
        mModel.value = modelName as (NSCopying & NSObjectProtocol)

        let mMake = AVMutableMetadataItem()
        mMake.keySpace = .quickTimeMetadata
        mMake.key = "com.apple.quicktime.make" as (NSCopying & NSObjectProtocol)
        mMake.value = "Apple" as (NSCopying & NSObjectProtocol)

        let mSw = AVMutableMetadataItem()
        mSw.keySpace = .quickTimeMetadata
        mSw.key = "com.apple.quicktime.software" as (NSCopying & NSObjectProtocol)
        mSw.value = "27.2" as (NSCopying & NSObjectProtocol)

        let mAudioMix = AVMutableMetadataItem()
        mAudioMix.keySpace = .quickTimeMetadata
        mAudioMix.key = "com.apple.photos.audiomix" as (NSCopying & NSObjectProtocol)
        mAudioMix.value = "enabled=1;default_mode=\(defaultMode);modes=Standard,In-Frame,Studio,Cinematic" as (NSCopying & NSObjectProtocol)

        export.metadata = [mModel, mMake, mSw, mAudioMix]

        await export.export()

        try? FileManager.default.removeItem(at: tempWavURL)
        try? FileManager.default.removeItem(at: tempApacURL)

        if export.status == .completed {
            print("SUCCESS")
        } else {
            print("EXPORT_FAILED: \(String(describing: export.error))")
        }
    } catch {
        print("EXCEPTION: \(error)")
    }
    semaphore.signal()
}
semaphore.wait()