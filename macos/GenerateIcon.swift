import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: GenerateIcon.swift <output.iconset>\n", stderr)
    exit(1)
}

let outputDir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

func drawIcon(pixelSize: Int) -> Data? {
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixelSize,
        pixelsHigh: pixelSize,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        return nil
    }
    rep.size = NSSize(width: pixelSize, height: pixelSize)

    guard let nsCtx = NSGraphicsContext(bitmapImageRep: rep) else {
        return nil
    }

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsCtx
    let ctx = nsCtx.cgContext
    let s = CGFloat(pixelSize)

    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    ctx.clear(CGRect(x: 0, y: 0, width: s, height: s))

    // Apple HIG macOS squircle proportions (~80.5% body centered in 1024 canvas)
    let inset = s * 0.097
    let bodyRect = CGRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset)
    let cornerRadius = bodyRect.width * 0.2237
    let squirclePath = CGPath(
        roundedRect: bodyRect,
        cornerWidth: cornerRadius,
        cornerHeight: cornerRadius,
        transform: nil
    )

    // Subtle elevation shadow under the app tile
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.018),
        blur: s * 0.038,
        color: NSColor(white: 0.0, alpha: 0.55).cgColor
    )
    ctx.addPath(squirclePath)
    ctx.setFillColor(NSColor(red: 0.04, green: 0.04, blue: 0.06, alpha: 1.0).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Background obsidian-indigo gradient clipped to squircle
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.clip()

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bgColors = [
        NSColor(red: 0x18 / 255.0, green: 0x1A / 255.0, blue: 0x2A / 255.0, alpha: 1.0).cgColor,
        NSColor(red: 0x09 / 255.0, green: 0x0A / 255.0, blue: 0x10 / 255.0, alpha: 1.0).cgColor
    ] as CFArray
    if let bgGradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            bgGradient,
            start: CGPoint(x: bodyRect.midX, y: bodyRect.maxY),
            end: CGPoint(x: bodyRect.midX, y: bodyRect.minY),
            options: []
        )
    }

    // Subtle ambient top aura glow
    let center = CGPoint(x: bodyRect.midX, y: bodyRect.midY)
    let glowColors = [
        NSColor(red: 0.04, green: 0.52, blue: 1.0, alpha: 0.24).cgColor,
        NSColor(red: 0.75, green: 0.35, blue: 0.95, alpha: 0.12).cgColor,
        NSColor(red: 0.0, green: 0.0, blue: 0.0, alpha: 0.0).cgColor
    ] as CFArray
    if let glow = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 0.55, 1.0]) {
        ctx.drawRadialGradient(
            glow,
            startCenter: center,
            startRadius: 0,
            endCenter: center,
            endRadius: bodyRect.width * 0.52,
            options: []
        )
    }
    ctx.restoreGState()

    // Crisp inner glass rim border
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.setLineWidth(max(1.0, s * 0.008))
    ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.14).cgColor)
    ctx.strokePath()
    ctx.restoreGState()

    // Luminous optical lens ring (#0A84FF -> #BF5AF2 -> #64D2FF)
    let ringRadius = bodyRect.width * 0.285
    let ringWidth = max(1.5, bodyRect.width * 0.068)
    let ringRect = CGRect(
        x: center.x - ringRadius,
        y: center.y - ringRadius,
        width: ringRadius * 2,
        height: ringRadius * 2
    )

    ctx.saveGState()
    ctx.addEllipse(in: ringRect)
    ctx.setLineWidth(ringWidth)
    ctx.replacePathWithStrokedPath()
    ctx.clip()

    let ringColors = [
        NSColor(red: 0x0A / 255.0, green: 0x84 / 255.0, blue: 0xFF / 255.0, alpha: 1.0).cgColor,
        NSColor(red: 0xBF / 255.0, green: 0x5A / 255.0, blue: 0xF2 / 255.0, alpha: 1.0).cgColor,
        NSColor(red: 0x64 / 255.0, green: 0xD2 / 255.0, blue: 0xFF / 255.0, alpha: 1.0).cgColor
    ] as CFArray
    if let ringGradient = CGGradient(colorsSpace: colorSpace, colors: ringColors, locations: [0.0, 0.52, 1.0]) {
        ctx.drawLinearGradient(
            ringGradient,
            start: CGPoint(x: ringRect.minX, y: ringRect.maxY),
            end: CGPoint(x: ringRect.maxX, y: ringRect.minY),
            options: []
        )
    }
    ctx.restoreGState()

    // Dark lens well behind aperture blades
    let innerWellRadius = ringRadius - ringWidth * 0.52
    ctx.saveGState()
    ctx.setFillColor(NSColor(red: 0.05, green: 0.05, blue: 0.09, alpha: 0.95).cgColor)
    ctx.fillEllipse(in: CGRect(
        x: center.x - innerWellRadius,
        y: center.y - innerWellRadius,
        width: innerWellRadius * 2,
        height: innerWellRadius * 2
    ))
    ctx.restoreGState()

    // Crisp 6-blade geometric aperture iris
    let bladeCount = 6
    let bladeOuterR = innerWellRadius * 0.92
    let bladeInnerR = innerWellRadius * 0.34

    ctx.saveGState()
    ctx.addEllipse(in: CGRect(
        x: center.x - bladeOuterR,
        y: center.y - bladeOuterR,
        width: bladeOuterR * 2,
        height: bladeOuterR * 2
    ))
    ctx.clip()

    for i in 0..<bladeCount {
        let a0 = CGFloat(i) * (.pi * 2.0 / CGFloat(bladeCount)) + .pi / 12.0
        let a1 = a0 + (.pi * 2.0 / CGFloat(bladeCount)) * 0.88
        let pInner = CGPoint(x: center.x + cos(a0) * bladeInnerR, y: center.y + sin(a0) * bladeInnerR)
        let pOuter1 = CGPoint(x: center.x + cos(a0 + 0.55) * bladeOuterR * 1.15, y: center.y + sin(a0 + 0.55) * bladeOuterR * 1.15)
        let pOuter2 = CGPoint(x: center.x + cos(a1 + 0.55) * bladeOuterR * 1.15, y: center.y + sin(a1 + 0.55) * bladeOuterR * 1.15)

        let blade = CGMutablePath()
        blade.move(to: pInner)
        blade.addLine(to: pOuter1)
        blade.addLine(to: pOuter2)
        blade.closeSubpath()

        let shade = 0.14 + 0.03 * Double(i % 3)
        ctx.addPath(blade)
        ctx.setFillColor(NSColor(red: shade, green: shade + 0.02, blue: shade + 0.08, alpha: 0.95).cgColor)
        ctx.fillPath()

        ctx.addPath(blade)
        ctx.setLineWidth(max(0.8, s * 0.006))
        ctx.setStrokeColor(NSColor(red: 0.40, green: 0.82, blue: 1.0, alpha: 0.45).cgColor)
        ctx.strokePath()
    }

    // Center iris ring highlight
    ctx.setLineWidth(max(1.0, s * 0.008))
    ctx.setStrokeColor(NSColor(red: 0.55, green: 0.85, blue: 1.0, alpha: 0.7).cgColor)
    ctx.strokeEllipse(in: CGRect(
        x: center.x - bladeInnerR,
        y: center.y - bladeInnerR,
        width: bladeInnerR * 2,
        height: bladeInnerR * 2
    ))
    ctx.restoreGState()

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

let sizes: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for (filename, px) in sizes {
    guard let png = drawIcon(pixelSize: px) else {
        fputs("Failed to render \(filename)\n", stderr)
        exit(1)
    }
    try png.write(to: outputDir.appendingPathComponent(filename))
}
