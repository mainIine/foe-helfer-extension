// Decodes every PNG listed in manifest.json (see tools/push/qr-render.mjs) with CoreImage and compares the text.
import CoreImage
import Foundation

struct Case: Decodable { let file: String; let text: String; let version: Int; let mask: Mask }
enum Mask: Decodable, CustomStringConvertible {
	case n(Int), s(String)
	init(from d: Decoder) throws { let c = try d.singleValueContainer(); if let i = try? c.decode(Int.self) { self = .n(i) } else { self = .s(try c.decode(String.self)) } }
	var description: String { switch self { case .n(let i): return String(i); case .s(let s): return s } }
}

let dir = CommandLine.arguments[1]
let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: URL(fileURLWithPath: dir + "/manifest.json")))
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
var failed = 0
for c in cases {
	let image = CIImage(contentsOf: URL(fileURLWithPath: c.file))!
	let got = detector.features(in: image).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
	if got != c.text { failed += 1; print("FAIL v\(c.version) mask \(c.mask): expected \(c.text.prefix(30)) got \(got ?? "nothing")") }
}
print("decoded \(cases.count - failed)/\(cases.count)")
