import Foundation
import AVFoundation
import CoreMedia

func fail(_ message: String) -> Never {
    if let data = "ERROR: \(message)\n".data(using: .utf8) {
        FileHandle.standardError.write(data)
    }
    exit(1)
}

func normalizeModel(_ raw: String) -> String {
    let tokens = ["16", "17", "18", "19", "20", "Ultra", "Vision"]
    for tok in tokens {
        if raw.contains(tok) {
            return raw
        }
    }
    return "iPhone 17 Pro Max"
}

func normalizeAudioMixMode(_ raw: String) -> String {
    switch raw.lowercased() {
    case "standard": return "Standard"
    case "in-frame": return "In-Frame"
    case "studio": return "Studio"
    case "cinematic": return "Cinematic"
    default: return "In-Frame"
    }
}

func buildCinematicAudioCinaBlob() -> Data {
    let params: [(String, Float)] = [
        ("RmxA", 0.5),
        ("DLvl", 0.0),
        ("ALvl", 0.0),
        ("DLds", -21.0),
        ("ALds", -21.0),
        ("RLds", -21.0),
        ("kpip", 0.0),
        ("avEQ", 0.0),
        ("ahpf", 20.0),
        ("ab1f", 100.0), ("ab1G", 0.0), ("ab1Q", 0.707),
        ("ab2f", 500.0), ("ab2G", 0.0), ("ab2Q", 0.707),
        ("ab3f", 2000.0), ("ab3G", 0.0), ("ab3Q", 0.707),
        ("ab4f", 8000.0), ("ab4G", 0.0), ("ab4Q", 0.707),
        ("dhpf", 20.0),
        ("db1f", 200.0), ("db1G", 0.0), ("db1Q", 0.707),
        ("db2f", 1000.0), ("db2G", 0.0), ("db2Q", 0.707),
        ("db3f", 4000.0), ("db3G", 0.0), ("db3Q", 0.707),
        ("bhpf", 20.0),
        ("bb1f", 100.0), ("bb1G", 0.0), ("bb1Q", 0.707),
        ("bb2f", 500.0), ("bb2G", 0.0), ("bb2Q", 0.707),
        ("bb3f", 2000.0), ("bb3G", 0.0), ("bb3Q", 0.707),
        ("bb4f", 8000.0), ("bb4G", 0.0), ("bb4Q", 0.707),
    ]

    func appendUInt32(_ d: inout Data, _ val: UInt32) {
        var be = val.bigEndian
        withUnsafeBytes(of: &be) { d.append(contentsOf: $0) }
    }

    func appendUInt16(_ d: inout Data, _ val: UInt16) {
        var be = val.bigEndian
        withUnsafeBytes(of: &be) { d.append(contentsOf: $0) }
    }

    func appendFourCC(_ d: inout Data, _ code: String) {
        let bytes = Array(code.utf8.prefix(4))
        d.append(contentsOf: bytes)
    }

    func appendFloat32(_ d: inout Data, _ val: Float) {
        appendUInt32(&d, val.bitPattern)
    }

    var cnhd = Data()
    appendUInt32(&cnhd, 20)
    appendFourCC(&cnhd, "cnhd")
    appendUInt32(&cnhd, 0)
    appendUInt32(&cnhd, 0)
    appendUInt32(&cnhd, 0)

    var paramBody = Data()
    for (fourCC, value) in params {
        appendFourCC(&paramBody, fourCC)
        appendFloat32(&paramBody, value)
    }

    var cnpm = Data()
    appendUInt32(&cnpm, UInt32(14 + paramBody.count))
    appendFourCC(&cnpm, "cnpm")
    appendUInt32(&cnpm, 0)
    appendUInt16(&cnpm, UInt16(params.count))
    cnpm.append(paramBody)

    var cina = Data()
    appendUInt32(&cina, UInt32(8 + cnhd.count + cnpm.count))
    appendFourCC(&cina, "cina")
    cina.append(cnhd)
    cina.append(cnpm)
    return cina
}

func makePCMSampleBuffer(
    samples: [Int16],
    frameCount: Int,
    pts: CMTime,
    formatDescription: CMAudioFormatDescription
) -> CMSampleBuffer? {
    let byteLen = samples.count * MemoryLayout<Int16>.size
    var blockBuf: CMBlockBuffer?
    let rc1 = CMBlockBufferCreateWithMemoryBlock(
        allocator: nil,
        memoryBlock: nil,
        blockLength: byteLen,
        blockAllocator: nil,
        customBlockSource: nil,
        offsetToData: 0,
        dataLength: byteLen,
        flags: 0,
        blockBufferOut: &blockBuf
    )
    guard rc1 == noErr, let bb = blockBuf else { return nil }
    let rc2 = samples.withUnsafeBytes { raw in
        CMBlockBufferReplaceDataBytes(
            with: raw.baseAddress!,
            blockBuffer: bb,
            offsetIntoDestination: 0,
            dataLength: byteLen
        )
    }
    guard rc2 == noErr else { return nil }

    var sbuf: CMSampleBuffer?
    let rc3 = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
        allocator: nil,
        dataBuffer: bb,
        formatDescription: formatDescription,
        sampleCount: frameCount,
        presentationTimeStamp: pts,
        packetDescriptions: nil,
        sampleBufferOut: &sbuf
    )
    guard rc3 == noErr else { return nil }
    return sbuf
}

func stereoToFOASampleBuffer(
    from stereoSBuf: CMSampleBuffer,
    foaFormatDescription: CMAudioFormatDescription
) -> CMSampleBuffer? {
    let frameCount = CMSampleBufferGetNumSamples(stereoSBuf)
    guard frameCount > 0, let bb = CMSampleBufferGetDataBuffer(stereoSBuf) else {
        return nil
    }
    var length = 0
    var ptr: UnsafeMutablePointer<Int8>?
    let rc = CMBlockBufferGetDataPointer(
        bb,
        atOffset: 0,
        lengthAtOffsetOut: nil,
        totalLengthOut: &length,
        dataPointerOut: &ptr
    )
    guard rc == noErr, let dataPtr = ptr else { return nil }

    let actualFrames = min(frameCount, length / (2 * MemoryLayout<Int16>.size))
    guard actualFrames > 0 else { return nil }

    let i16 = UnsafeRawPointer(dataPtr).assumingMemoryBound(to: Int16.self)
    var foa = [Int16](repeating: 0, count: actualFrames * 4)
    for i in 0..<actualFrames {
        let l = Double(i16[i * 2])
        let r = Double(i16[i * 2 + 1])
        foa[i * 4 + 0] = Int16(clamping: Int(round((l + r) * 0.5)))      // W
        foa[i * 4 + 1] = Int16(clamping: Int(round((l - r) * 0.35355)))  // Y
        foa[i * 4 + 2] = 0                                               // Z
        foa[i * 4 + 3] = Int16(clamping: Int(round((l + r) * 0.35355)))  // X
    }
    let pts = CMSampleBufferGetPresentationTimeStamp(stereoSBuf)
    return makePCMSampleBuffer(
        samples: foa,
        frameCount: actualFrames,
        pts: pts,
        formatDescription: foaFormatDescription
    )
}

func qtMetadataItem(key: String, value: String) -> AVMutableMetadataItem {
    let item = AVMutableMetadataItem()
    item.keySpace = .quickTimeMetadata
    item.key = key as (NSCopying & NSObjectProtocol)
    item.value = value as (NSCopying & NSObjectProtocol)
    return item
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fail("Usage: spatial_muxer <input_video> <output.mov> [model] [audioMixDefault]")
}

let inURL = URL(fileURLWithPath: args[1])
let outURL = URL(fileURLWithPath: args[2])
let modelName = normalizeModel(args.count > 3 ? args[3] : "iPhone 17 Pro Max")
let _ = normalizeAudioMixMode(args.count > 4 ? args[4] : "In-Frame")

let sem = DispatchSemaphore(value: 0)
Task {
    do {
        let asset = AVURLAsset(url: inURL)
        let vTracks = try await asset.loadTracks(withMediaType: .video)
        guard let vTrack = vTracks.first else {
            fail("No video track found in input file")
        }
        let aTracks = try await asset.loadTracks(withMediaType: .audio)
        let duration = try await asset.load(.duration)
        let existingMetadata = try await asset.load(.metadata)
        let vPreferredTransform = try await vTrack.load(.preferredTransform)
        let vTimeScale = try await vTrack.load(.naturalTimeScale)
        let vFormatDescriptions = try await vTrack.load(.formatDescriptions)
        guard let vFmtDesc = vFormatDescriptions.first else {
            fail("Video track has no format description")
        }

        // Prefer non-APAC audio track (stereo/mono source) when re-processing already-spatial files
        var primaryAudioTrack: AVAssetTrack? = nil
        for track in aTracks {
            let fds = try await track.load(.formatDescriptions)
            let isAPAC = fds.contains { fd in
                CMFormatDescriptionGetMediaSubType(fd) == kAudioFormatAPAC
            }
            if !isAPAC {
                primaryAudioTrack = track
                break
            }
        }
        if primaryAudioTrack == nil {
            primaryAudioTrack = aTracks.first
        }

        if FileManager.default.fileExists(atPath: outURL.path) {
            try FileManager.default.removeItem(at: outURL)
        }

        let writer = try AVAssetWriter(outputURL: outURL, fileType: .mov)
        writer.shouldOptimizeForNetworkUse = false

        // Preserve non-Live-Photo creationDate & location metadata, plus Apple device metadata
        var outMeta: [AVMetadataItem] = []
        for item in existingMetadata {
            let idStr = (item.identifier?.rawValue ?? "").lowercased()
            if idStr.contains("live-photo") ||
               idStr.contains("content.identifier") ||
               idStr.hasSuffix(".make") ||
               idStr.hasSuffix(".model") ||
               idStr.hasSuffix(".software") {
                continue
            }
            if item.identifier == .commonIdentifierCreationDate ||
               item.identifier == .quickTimeMetadataCreationDate ||
               item.identifier == .commonIdentifierLocation ||
               item.identifier == .quickTimeMetadataLocationISO6709 {
                outMeta.append(item)
            }
        }
        outMeta.append(qtMetadataItem(key: "com.apple.quicktime.make", value: "Apple"))
        outMeta.append(qtMetadataItem(key: "com.apple.quicktime.model", value: modelName))
        outMeta.append(qtMetadataItem(key: "com.apple.quicktime.software", value: "27.2"))
        writer.metadata = outMeta

        // Track 1: Video passthrough
        let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: vFmtDesc)
        vIn.transform = vPreferredTransform
        vIn.mediaTimeScale = vTimeScale
        vIn.expectsMediaDataInRealTime = false
        guard writer.canAdd(vIn) else { fail("Cannot add video writer input") }
        writer.add(vIn)

        // Track 2: Stereo AAC fallback
        var stAcl = AudioChannelLayout(
            mChannelLayoutTag: kAudioChannelLayoutTag_Stereo,
            mChannelBitmap: AudioChannelBitmap(rawValue: 0),
            mNumberChannelDescriptions: 0,
            mChannelDescriptions: AudioChannelDescription()
        )
        let stAclData = Data(bytes: &stAcl, count: MemoryLayout<AudioChannelLayout>.size)
        let aStereoIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 48000,
            AVNumberOfChannelsKey: 2,
            AVChannelLayoutKey: stAclData,
            AVEncoderBitRateKey: 128000,
        ])
        aStereoIn.marksOutputTrackAsEnabled = true
        aStereoIn.expectsMediaDataInRealTime = false
        guard writer.canAdd(aStereoIn) else { fail("Cannot add stereo audio writer input") }
        writer.add(aStereoIn)

        // Track 3: Spatial APAC (4ch HOA_ACN_SN3D, AppleCapture_Spatial)
        var hoaAcl = AudioChannelLayout(
            mChannelLayoutTag: kAudioChannelLayoutTag_HOA_ACN_SN3D | 4,
            mChannelBitmap: AudioChannelBitmap(rawValue: 0),
            mNumberChannelDescriptions: 0,
            mChannelDescriptions: AudioChannelDescription()
        )
        let hoaAclData = Data(bytes: &hoaAcl, count: MemoryLayout<AudioChannelLayout>.size)
        let aSpatialIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [
            AVFormatIDKey: kAudioFormatAPAC,
            AVSampleRateKey: 48000,
            AVNumberOfChannelsKey: 4,
            AVChannelLayoutKey: hoaAclData,
            AVEncoderBitRateKey: 384000,
            AVEncoderContentSourceKey: AVAudioContentSource.appleCapture_Spatial.rawValue,
        ])
        aSpatialIn.marksOutputTrackAsEnabled = false
        aSpatialIn.expectsMediaDataInRealTime = false
        aSpatialIn.addTrackAssociation(withTrackOf: aStereoIn, type: AVAssetTrack.AssociationType.audioFallback.rawValue)
        guard writer.canAdd(aSpatialIn) else { fail("Cannot add spatial APAC writer input") }
        writer.add(aSpatialIn)

        // Alternate group for stereo + spatial tracks
        let audioGroup = AVAssetWriterInputGroup(inputs: [aStereoIn, aSpatialIn], defaultInput: aStereoIn)
        if writer.canAdd(audioGroup) {
            writer.add(audioGroup)
        }

        // Track 4: Timed metadata track (com.apple.quicktime.cinematic-audio) pointing to APAC Track 3
        let metaSpec: [[String: Any]] = [[
            kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier as String:
                kCMMetadataIdentifier_QuickTimeMetadataSpatialAudioMix as String,
            kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType as String:
                kCMMetadataBaseDataType_RawData as String,
        ]]
        var metaFmtDesc: CMMetadataFormatDescription?
        let metaFmtRc = CMMetadataFormatDescriptionCreateWithMetadataSpecifications(
            allocator: nil,
            metadataType: kCMMetadataFormatType_Boxed,
            metadataSpecifications: metaSpec as CFArray,
            formatDescriptionOut: &metaFmtDesc
        )
        guard metaFmtRc == noErr, let validMetaFmt = metaFmtDesc else {
            fail("Failed to create metadata format description (\(metaFmtRc))")
        }
        let metaIn = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: validMetaFmt)
        metaIn.expectsMediaDataInRealTime = false
        metaIn.addTrackAssociation(withTrackOf: aSpatialIn, type: AVAssetTrack.AssociationType.metadataReferent.rawValue)
        let metaAdaptor = AVAssetWriterInputMetadataAdaptor(assetWriterInput: metaIn)
        guard writer.canAdd(metaIn) else { fail("Cannot add timed metadata writer input") }
        writer.add(metaIn)

        // Format descriptions for LPCM buffers (used for FOA conversion and silence fallback)
        var stereoASBD = AudioStreamBasicDescription(
            mSampleRate: 48000,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
            mBytesPerPacket: 4,
            mFramesPerPacket: 1,
            mBytesPerFrame: 4,
            mChannelsPerFrame: 2,
            mBitsPerChannel: 16,
            mReserved: 0
        )
        var stereoLPCMDesc: CMAudioFormatDescription?
        stAclData.withUnsafeBytes { raw in
            _ = CMAudioFormatDescriptionCreate(
                allocator: nil,
                asbd: &stereoASBD,
                layoutSize: stAclData.count,
                layout: raw.baseAddress!.assumingMemoryBound(to: AudioChannelLayout.self),
                magicCookieSize: 0,
                magicCookie: nil,
                extensions: nil,
                formatDescriptionOut: &stereoLPCMDesc
            )
        }
        guard let validStereoDesc = stereoLPCMDesc else {
            fail("Failed to create stereo LPCM format description")
        }

        var foaASBD = AudioStreamBasicDescription(
            mSampleRate: 48000,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
            mBytesPerPacket: 8,
            mFramesPerPacket: 1,
            mBytesPerFrame: 8,
            mChannelsPerFrame: 4,
            mBitsPerChannel: 16,
            mReserved: 0
        )
        var foaLPCMDesc: CMAudioFormatDescription?
        hoaAclData.withUnsafeBytes { raw in
            _ = CMAudioFormatDescriptionCreate(
                allocator: nil,
                asbd: &foaASBD,
                layoutSize: hoaAclData.count,
                layout: raw.baseAddress!.assumingMemoryBound(to: AudioChannelLayout.self),
                magicCookieSize: 0,
                magicCookie: nil,
                extensions: nil,
                formatDescriptionOut: &foaLPCMDesc
            )
        }
        guard let validFOADesc = foaLPCMDesc else {
            fail("Failed to create FOA LPCM format description")
        }

        // Dedicated readers per input track to prevent any deadlock
        let vReader = try AVAssetReader(asset: asset)
        let vOut = AVAssetReaderTrackOutput(track: vTrack, outputSettings: nil)
        vOut.alwaysCopiesSampleData = false
        vReader.add(vOut)

        let lpcmReadSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 48000,
            AVNumberOfChannelsKey: 2,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]

        var stReader: AVAssetReader? = nil
        var stOut: AVAssetReaderTrackOutput? = nil
        var spReader: AVAssetReader? = nil
        var spOut: AVAssetReaderTrackOutput? = nil
        if let aTrack = primaryAudioTrack {
            let sr1 = try AVAssetReader(asset: asset)
            let so1 = AVAssetReaderTrackOutput(track: aTrack, outputSettings: lpcmReadSettings)
            sr1.add(so1)
            stReader = sr1
            stOut = so1

            let sr2 = try AVAssetReader(asset: asset)
            let so2 = AVAssetReaderTrackOutput(track: aTrack, outputSettings: lpcmReadSettings)
            sr2.add(so2)
            spReader = sr2
            spOut = so2
        }

        guard writer.startWriting() else {
            fail("AVAssetWriter startWriting failed: \(String(describing: writer.error))")
        }
        writer.startSession(atSourceTime: .zero)

        guard vReader.startReading() else {
            fail("Video AVAssetReader startReading failed: \(String(describing: vReader.error))")
        }
        if let sr1 = stReader, !sr1.startReading() {
            fail("Stereo audio AVAssetReader startReading failed: \(String(describing: sr1.error))")
        }
        if let sr2 = spReader, !sr2.startReading() {
            fail("Spatial audio AVAssetReader startReading failed: \(String(describing: sr2.error))")
        }

        // Write timed metadata sample for Track 4
        let cinaData = buildCinematicAudioCinaBlob()
        let metaItem = AVMutableMetadataItem()
        metaItem.identifier = AVMetadataIdentifier(
            rawValue: kCMMetadataIdentifier_QuickTimeMetadataSpatialAudioMix as String
        )
        metaItem.dataType = kCMMetadataBaseDataType_RawData as String
        metaItem.value = cinaData as NSData
        let metaDur = CMTimeCompare(duration, .zero) > 0
            ? duration
            : CMTime(value: 1, timescale: 600)
        let metaGroup = AVTimedMetadataGroup(
            items: [metaItem],
            timeRange: CMTimeRange(start: .zero, duration: metaDur)
        )
        if !metaAdaptor.append(metaGroup) {
            fail("Failed to append timed metadata group: \(String(describing: writer.error))")
        }
        metaIn.markAsFinished()

        // Pump Video, Stereo Audio, and Spatial Audio concurrently on independent serial queues
        let group = DispatchGroup()
        let videoQueue = DispatchQueue(label: "auralens.mux.video")
        let stereoQueue = DispatchQueue(label: "auralens.mux.stereo")
        let spatialQueue = DispatchQueue(label: "auralens.mux.spatial")

        let durSecs = max(0.1, CMTimeGetSeconds(duration))
        let totalSilenceFrames = max(4096, Int(round(durSecs * 48000.0)))
        let silenceChunkSize = 4096

        group.enter()
        var videoFinished = false
        vIn.requestMediaDataWhenReady(on: videoQueue) {
            if videoFinished { return }
            while vIn.isReadyForMoreMediaData {
                if let sb = vOut.copyNextSampleBuffer() {
                    if !vIn.append(sb) {
                        videoFinished = true
                        vIn.markAsFinished()
                        group.leave()
                        return
                    }
                } else {
                    videoFinished = true
                    vIn.markAsFinished()
                    group.leave()
                    return
                }
            }
        }

        group.enter()
        var stereoFinished = false
        var stereoSilencePos = 0
        aStereoIn.requestMediaDataWhenReady(on: stereoQueue) {
            if stereoFinished { return }
            while aStereoIn.isReadyForMoreMediaData {
                if let so1 = stOut {
                    if let sb = so1.copyNextSampleBuffer() {
                        if !aStereoIn.append(sb) {
                            stereoFinished = true
                            aStereoIn.markAsFinished()
                            group.leave()
                            return
                        }
                    } else {
                        stereoFinished = true
                        aStereoIn.markAsFinished()
                        group.leave()
                        return
                    }
                } else {
                    let remaining = totalSilenceFrames - stereoSilencePos
                    if remaining <= 0 {
                        stereoFinished = true
                        aStereoIn.markAsFinished()
                        group.leave()
                        return
                    }
                    let chunk = min(silenceChunkSize, remaining)
                    let zeros = [Int16](repeating: 0, count: chunk * 2)
                    let pts = CMTime(value: CMTimeValue(stereoSilencePos), timescale: 48000)
                    if let sb = makePCMSampleBuffer(
                        samples: zeros,
                        frameCount: chunk,
                        pts: pts,
                        formatDescription: validStereoDesc
                    ) {
                        if !aStereoIn.append(sb) {
                            stereoFinished = true
                            aStereoIn.markAsFinished()
                            group.leave()
                            return
                        }
                    }
                    stereoSilencePos += chunk
                }
            }
        }

        group.enter()
        var spatialFinished = false
        var spatialSilencePos = 0
        aSpatialIn.requestMediaDataWhenReady(on: spatialQueue) {
            if spatialFinished { return }
            while aSpatialIn.isReadyForMoreMediaData {
                if let so2 = spOut {
                    if let sb = so2.copyNextSampleBuffer() {
                        if let foaSB = stereoToFOASampleBuffer(
                            from: sb,
                            foaFormatDescription: validFOADesc
                        ) {
                            if !aSpatialIn.append(foaSB) {
                                spatialFinished = true
                                aSpatialIn.markAsFinished()
                                group.leave()
                                return
                            }
                        }
                    } else {
                        spatialFinished = true
                        aSpatialIn.markAsFinished()
                        group.leave()
                        return
                    }
                } else {
                    let remaining = totalSilenceFrames - spatialSilencePos
                    if remaining <= 0 {
                        spatialFinished = true
                        aSpatialIn.markAsFinished()
                        group.leave()
                        return
                    }
                    let chunk = min(silenceChunkSize, remaining)
                    let zeros = [Int16](repeating: 0, count: chunk * 4)
                    let pts = CMTime(value: CMTimeValue(spatialSilencePos), timescale: 48000)
                    if let sb = makePCMSampleBuffer(
                        samples: zeros,
                        frameCount: chunk,
                        pts: pts,
                        formatDescription: validFOADesc
                    ) {
                        if !aSpatialIn.append(sb) {
                            spatialFinished = true
                            aSpatialIn.markAsFinished()
                            group.leave()
                            return
                        }
                    }
                    spatialSilencePos += chunk
                }
            }
        }

        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            group.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
                cont.resume()
            }
        }

        await writer.finishWriting()
        if writer.status == .completed {
            print("SUCCESS")
        } else {
            fail("AVAssetWriter finished with status \(writer.status.rawValue): \(String(describing: writer.error))")
        }
    } catch {
        fail("Unhandled exception: \(error)")
    }
    sem.signal()
}
sem.wait()
