import Foundation
import Metal
// How many threads of each program a group may have: the fewer, the more registers it takes. And how long it is, as the driver keeps it.
guard let device = MTLCreateSystemDefaultDevice() else { print("OCCUPE aucune carte"); exit(0) }
print("OCCUPE \(device.name)")
for path in CommandLine.arguments.dropFirst() {
  let name = (path as NSString).lastPathComponent
  do {
    let options = MTLCompileOptions()
    let library = try device.makeLibrary(source: String(contentsOfFile: path, encoding: .utf8), options: options)
    guard let function = library.makeFunction(name: "main_") else { print("OCCUPE \(name) sans entrée \(library.functionNames)"); continue }
    let how = MTLComputePipelineDescriptor()
    how.computeFunction = function
    let began = Date()
    let pipeline = try device.makeComputePipelineState(descriptor: how, options: [], reflection: nil)
    let took = Date().timeIntervalSince(began)
    var long = -1
    if let archive = try? device.makeBinaryArchive(descriptor: MTLBinaryArchiveDescriptor()) {
      try? archive.addComputePipelineFunctions(descriptor: how)
      let to = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(name + ".bin")
      try? archive.serialize(to: to)
      long = (try? FileManager.default.attributesOfItem(atPath: to.path)[.size] as? Int) ?? -1
    }
    print("OCCUPE \(name) \(pipeline.maxTotalThreadsPerThreadgroup) fils, \(pipeline.threadExecutionWidth) ensemble, \(long) octets, \(String(format: "%.2f", took)) s, pile \(pipeline.staticThreadgroupMemoryLength)")
  } catch { print("OCCUPE \(name) \(String(describing: error).prefix(400))") }
}
