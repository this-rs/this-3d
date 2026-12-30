// swiftc -O scripts/flora-gpu.swift -o flora-gpu && ./flora-gpu scenes.bin
// Each GPU sample covers full, independently cleared passes. Upload, pipeline
// compilation and the check of the resulting pixels are outside the samples.
import Foundation
import Metal

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("flora-gpu: " + message + "\n").utf8))
    exit(1)
}

struct Input {
    let data: Data
    var offset = 0

    mutating func take(_ size: Int) -> Data {
        guard size > 0, size <= data.count - offset else { fail("truncated scene") }
        defer { offset += size }
        return data[offset..<(offset + size)]
    }

    mutating func word() -> Int {
        take(4).withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            Int(UInt32(littleEndian: bytes.loadUnaligned(as: UInt32.self)))
        }
    }
}

struct Scene {
    let atlas: MTLTexture
    let vertices, indices: MTLBuffer
    let count: Int

    init(_ input: inout Input, _ device: MTLDevice) {
        let w = input.word(), h = input.word(), layers = input.word()
        let n = input.word(), m = input.word()
        guard (1...16384).contains(w), (1...16384).contains(h), layers == 18,
              n > 0, m > 0, m % 3 == 0 else { fail("invalid scene dimensions") }
        let alpha = input.take(w * h * layers)
        let desc = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .r8Unorm, width: w, height: h, mipmapped: false)
        desc.textureType = .type2DArray
        desc.arrayLength = layers
        desc.storageMode = .shared
        desc.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: desc) else { fail("atlas allocation") }
        alpha.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            for i in 0..<layers {
                texture.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, slice: i,
                                withBytes: raw.baseAddress!.advanced(by: i * w * h),
                                bytesPerRow: w, bytesPerImage: w * h)
            }
        }
        atlas = texture
        func upload(_ data: Data) -> MTLBuffer {
            data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                guard let buffer = device.makeBuffer(bytes: bytes.baseAddress!, length: bytes.count,
                                                     options: .storageModeShared) else { fail("mesh allocation") }
                return buffer
            }
        }
        vertices = upload(input.take(n * 6 * 4))
        let elements = input.take(m * 4)
        elements.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            for i in 0..<m {
                guard Int(raw.loadUnaligned(fromByteOffset: 4 * i, as: UInt32.self)) < n else {
                    fail("index out of range")
                }
            }
        }
        indices = upload(elements)
        count = m
    }
}

guard CommandLine.arguments.count == 2 else { fail("usage: flora-gpu scenes.bin") }
guard let device = MTLCreateSystemDefaultDevice(),
      device.name.hasPrefix("Apple"),
      !["software", "swiftshader", "llvmpipe"].contains(where: { device.name.lowercased().contains($0) })
else { fail("an Apple Metal GPU is required") }

// portrait_gpu.rs projects each specimen into one square of a 6 by 3 grid.
let tile = 256
let width = 6 * tile, height = 3 * tile, repetitions = 16, warmupPairs = 4, pairs = 30
let shaders = try device.makeLibrary(source: """
    #include <metal_stdlib>
    using namespace metal;
    struct V { float4 position [[position]]; float2 uv; float layer [[flat]]; };
    vertex V tree(uint id [[vertex_id]], const device float *data [[buffer(0)]]) {
        const device float *v = data + 6 * id;
        return {float4(v[0], v[1], v[2], 1), float2(v[3], v[4]), v[5]};
    }
    fragment float4 mask(V v [[stage_in]], texture2d_array<float> atlas [[texture(0)]]) {
        constexpr sampler s(coord::normalized, address::clamp_to_edge, filter::nearest);
        if (v.layer >= 0 && atlas.sample(s, v.uv, uint(v.layer)).r < 0.5) discard_fragment();
        return float4(1);
    }
    """, options: nil)
let pipelineDesc = MTLRenderPipelineDescriptor()
pipelineDesc.vertexFunction = shaders.makeFunction(name: "tree")
pipelineDesc.fragmentFunction = shaders.makeFunction(name: "mask")
pipelineDesc.colorAttachments[0].pixelFormat = .r8Unorm
pipelineDesc.depthAttachmentPixelFormat = .depth32Float
let pipeline = try device.makeRenderPipelineState(descriptor: pipelineDesc)
let depthDesc = MTLDepthStencilDescriptor()
depthDesc.depthCompareFunction = .lessEqual
depthDesc.isDepthWriteEnabled = true
let target = MTLTextureDescriptor.texture2DDescriptor(
    pixelFormat: .r8Unorm, width: width, height: height, mipmapped: false)
target.usage = .renderTarget
target.storageMode = .shared
guard let color = device.makeTexture(descriptor: target) else { fail("color allocation") }
target.pixelFormat = .depth32Float
target.storageMode = .private
guard let depth = device.makeTexture(descriptor: target),
      let depthState = device.makeDepthStencilState(descriptor: depthDesc),
      let queue = device.makeCommandQueue() else { fail("render setup") }
let pass = MTLRenderPassDescriptor()
pass.colorAttachments[0].texture = color
pass.colorAttachments[0].loadAction = .clear
pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
pass.colorAttachments[0].storeAction = .store
pass.depthAttachment.texture = depth
pass.depthAttachment.loadAction = .clear
pass.depthAttachment.clearDepth = 1
pass.depthAttachment.storeAction = .dontCare

func draw(_ scene: Scene) -> Double {
    guard let command = queue.makeCommandBuffer() else { fail("command allocation") }
    for _ in 0..<repetitions {
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { fail("render encoder") }
        encoder.setRenderPipelineState(pipeline)
        encoder.setDepthStencilState(depthState)
        encoder.setCullMode(.none)
        encoder.setVertexBuffer(scene.vertices, offset: 0, index: 0)
        encoder.setFragmentTexture(scene.atlas, index: 0)
        encoder.drawIndexedPrimitives(type: .triangle, indexCount: scene.count,
                                      indexType: .uint32, indexBuffer: scene.indices, indexBufferOffset: 0)
        encoder.endEncoding()
    }
    command.commit()
    command.waitUntilCompleted()
    guard command.status == .completed else { fail(command.error?.localizedDescription ?? "GPU failure") }
    let ms = (command.gpuEndTime - command.gpuStartTime) * 1000 / Double(repetitions)
    guard command.gpuStartTime > 0, ms.isFinite, ms > 0 else { fail("invalid GPU timestamps") }
    return ms
}

func readMask() -> [UInt8] {
    var bytes = [UInt8](repeating: 0, count: width * height)
    bytes.withUnsafeMutableBytes { raw in
        color.getBytes(raw.baseAddress!, bytesPerRow: width,
                       from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
    }
    return bytes
}

func median(_ values: [Double]) -> Double {
    let a = values.sorted()
    return (a[(a.count - 1) / 2] + a[a.count / 2]) / 2
}

func measure(_ input: inout Input) -> [String: Any] {
    let level = input.word(), angle = Float(bitPattern: UInt32(input.word()))
    let scenes = [Scene(&input, device), Scene(&input, device)]
    var times = [[Double](), [Double]()], pixels = [0, 0]
    var masks = [[UInt8](), [UInt8]()]
    for i in -warmupPairs..<pairs {
        for j in [i & 1, 1 - (i & 1)] {
            let time = autoreleasepool { draw(scenes[j]) }
            if i == -1 { masks[j] = readMask() }
            if i >= 0 { times[j].append(time) }
        }
    }
    if angle == 0 && masks[0] != masks[1] { fail("the identical zero-degree inputs rendered differently") }
    for j in 0..<2 {
        pixels[j] = masks[j].filter { $0 != 0 }.count
        // On this fixed stand, wood alone covers less than one percent.
        guard pixels[j] > masks[j].count / 100, pixels[j] < masks[j].count else {
            fail("unexpected stand coverage at LOD \(level), \(angle) degrees, variant \(j): \(pixels[j]) pixels")
        }
    }
    func result(_ j: Int) -> [String: Any] {
        let t = times[j], a = scenes[j].atlas
        return ["triangles": scenes[j].count / 3, "atlasBytes": a.width * a.height * a.arrayLength,
                "pixels": pixels[j], "medianMs": median(t), "p95Ms": t.sorted()[(95 * pairs - 1) / 100],
                "samplesMs": t]
    }
    let ratios = zip(times[0], times[1]).map { $0.1 / $0.0 }
    return ["level": level, "angle": angle, "before": result(0), "after": result(1),
            "medianPairedRatio": median(ratios)]
}

var input = Input(data: try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]), options: .mappedIfSafe))
guard input.word() == 0x464c4f52 else { fail("wrong scene format") }
let n = input.word()
guard n > 0 else { fail("no scene pairs") }
var scenes: [[String: Any]] = []
for _ in 0..<n {
    scenes.append(autoreleasepool { measure(&input) })
}
guard input.offset == input.data.count else { fail("extra data after last scene") }
let report: [String: Any] = [
    "device": device.name, "backend": "Metal", "width": width, "height": height,
    "repetitions": repetitions, "warmupPairs": warmupPairs, "pairs": pairs, "scenes": scenes
]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys, .prettyPrinted]))
