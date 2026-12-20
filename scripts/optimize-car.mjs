// Optimizes the sports-car GLB for mobile: ~359k -> ~36k triangles, ~1.7 MB -> ~0.4 MB.
//
// Usage:
//   npm run optimize:car -- [input.glb] [output.glb]
// Defaults read and overwrite public/models/sportscar.glb. Run it ONCE on the
// original model; running it again on the optimized output would decimate twice.
//
// The source model (Ferrari 458 Italia by vicent091036, CC BY 4.0, from the
// Three.js examples) has no textures, so TEXCOORD_0 is dead weight. Its
// vertices are split at every normal/UV seam, which blocks meshoptimizer
// simplification almost entirely (~308k triangles no matter the ratio).
// Dropping UVs and normals lets weld() merge by position, simplify() actually
// decimate, and normals() recompute smooth shading afterwards. Node and
// material names (body, glass, wheel_fl, rim_*, ...) are preserved because
// SceneRenderer looks them up to paint team colors and spin the wheels.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, normals, prune, dedup, quantize, draco } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

const input = process.argv[2] ?? 'public/models/sportscar.glb';
const output = process.argv[3] ?? input;

function countTriangles(doc) {
  let total = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const position = prim.getAttribute('POSITION');
      total += Math.floor((indices ? indices.getCount() : position.getCount()) / 3);
    }
  }
  return total;
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});
await MeshoptSimplifier.ready;

const doc = await io.read(input);
console.log(`input:  ${input} (${countTriangles(doc).toLocaleString('en-US')} triangles)`);

for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    prim.setAttribute('TEXCOORD_0', null);
    prim.setAttribute('NORMAL', null);
  }
}

await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: 0.1, error: 0.01 }),
  normals({ overwrite: true }),
  prune(),
  dedup(),
  quantize(),
  draco(),
);

console.log(`output: ${output} (${countTriangles(doc).toLocaleString('en-US')} triangles)`);
await io.write(output, doc);
