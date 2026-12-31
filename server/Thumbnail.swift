// One already-authorized image arrives on stdin. The worker never receives a path,
// project data or metadata to copy. Only a newly encoded first frame leaves stdout.
import Foundation
import ImageIO

private let maxBytes = 64 * 1024
private let allowed = ["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp", "public.avif"]

private func thumbnail() throws -> Data? {
    guard let input = try FileHandle.standardInput.read(upToCount: 20_000_001), input.count <= 20_000_000,
          let source = CGImageSourceCreateWithData(input as CFData, nil),
          let type = CGImageSourceGetType(source), allowed.contains(type as String),
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = info[kCGImagePropertyPixelWidth] as? Int, let h = info[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0, w <= 96_000_000 / h else { return nil }
    // Decode at preview scale and respect the camera orientation. Preserve transparent
    // artwork as PNG. Reduce resolution only when the encoded image exceeds its budget.
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: min(max(w, h), 480),
        kCGImageSourceShouldCacheImmediately: true
    ]
    guard let preview = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let alpha = info[kCGImagePropertyHasAlpha] as? Bool == true
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let format = CGImageAlphaInfo.premultipliedLast.rawValue
    for maxSide in [480, 340, 224, 112] {
        let scale = min(1.0, Double(maxSide) / Double(max(preview.width, preview.height)))
        let width = max(1, Int((Double(preview.width) * scale).rounded()))
        let height = max(1, Int((Double(preview.height) * scale).rounded()))
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: width * 4, space: space, bitmapInfo: format) else { return nil }
        context.interpolationQuality = .high
        context.draw(preview, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let bitmap = context.makeImage(), let data = context.data else { return nil }
        let pixels = data.assumingMemoryBound(to: UInt8.self)
        let transparent = alpha && stride(from: 3, to: width * height * 4, by: 4).contains { pixels[$0] < 255 }
        for quality in transparent ? [1.0] : [0.78, 0.56] {
            let output = NSMutableData()
            let type = transparent ? "public.png" : "public.jpeg"
            guard let destination = CGImageDestinationCreateWithData(output, type as CFString, 1, nil) else { return nil }
            let settings: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
            CGImageDestinationAddImage(destination, bitmap, settings as CFDictionary)
            guard CGImageDestinationFinalize(destination) else { return nil }
            if output.length <= maxBytes { return output as Data }
        }
    }
    return nil
}

guard let result = try? thumbnail() else { exit(1) }
try FileHandle.standardOutput.write(contentsOf: result)
