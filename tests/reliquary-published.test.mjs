import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const appDir = join(root, 'static/games/reliquary-app');

const expectedGlbs = [
    'reliquary.glb',
    'workbench.glb',
    'micro_chamber.glb',
    'items/brass_key.glb',
    'items/astrolabe_plate.glb',
    'items/brass_pin.glb',
    'items/brass_screwdriver.glb',
    'items/pocket_cryptex.glb',
    'items/quartz_prism.glb',
    'items/micro_key.glb',
    'items/eyepiece_frame.glb',
    'items/cobalt_lens.glb',
    'items/gear_12t.glb',
    'items/gear_16t.glb',
    'items/gear_20t.glb',
    'items/aether_capstone.glb',
];

function parseGlbJson(filePath) {
    const raw = readFileSync(filePath);
    assert.ok(raw.length >= 20, `${filePath}: truncated GLB`);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    assert.equal(view.getUint32(0, true), 0x46546c67, `${filePath}: bad GLB magic`);
    assert.equal(view.getUint32(4, true), 2, `${filePath}: expected glTF 2.0`);
    assert.equal(view.getUint32(8, true), raw.length, `${filePath}: length mismatch`);
    const jsonLen = view.getUint32(12, true);
    assert.equal(view.getUint32(16, true), 0x4e4f534a, `${filePath}: missing JSON chunk`);
    return JSON.parse(raw.subarray(20, 20 + jsonLen).toString('utf8'));
}

function assertNotGitIgnored(relativePath) {
    const res = spawnSync('git', ['check-ignore', '--no-index', '-q', relativePath], { cwd: root });
    assert.equal(res.status, 1, `${relativePath} must not be ignored by Git`);
}

test('reliquary page, cover, and offline web bundle are present and self-contained', () => {
    const page = readFileSync(join(root, 'content/games/reliquary.md'), 'utf8');
    assert.match(page, /game_url:\s*"\/games\/reliquary-app\/index\.html"/);
    assert.ok(existsSync(join(root, 'assets/covers/reliquary.jpg')), 'cover image must exist');

    const html = readFileSync(join(appDir, 'index.html'), 'utf8');
    const assetRefs = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(assetRefs.length >= 2, 'index.html must reference built relative assets');
    for (const ref of assetRefs) {
        const rel = join('static/games/reliquary-app', ref.slice(2));
        assert.ok(existsSync(join(root, rel)), `referenced asset ${rel} must exist`);
        assertNotGitIgnored(rel);
    }

    const assetFiles = readdirSync(join(appDir, 'assets'));
    assert.equal(assetFiles.filter(f => f.endsWith('.map')).length, 0, 'source maps must not be published');

    const entryJs = assetFiles.find(f => /^index-.*\.js$/.test(f));
    assert.ok(entryJs, 'main entry bundle must exist');
    const bundle = readFileSync(join(appDir, 'assets', entryJs), 'utf8');
    assert.match(bundle, /arcade:ready/);
    assert.match(bundle, /arcade:hello/);
    assert.match(bundle, /arcade:error/);
    assert.match(bundle, /arcade:pause/);
    assert.match(bundle, /arcade:resume/);
    assert.match(bundle, /\.\/draco\//);
    assert.doesNotMatch(bundle, /https?:\/\/(?:cdn|fonts|unpkg|jsdelivr|googleapis)/i);

    for (const file of ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js']) {
        const rel = `static/games/reliquary-app/draco/${file}`;
        assert.ok(existsSync(join(root, rel)), `${rel} must be shipped locally`);
        assertNotGitIgnored(rel);
    }
});

test('all 16 published reliquary GLBs are valid, offline, Draco+WebP compressed, and preserve key nodes', () => {
    const requiredNodes = new Map([
        ['reliquary.glb', ['ANIM_CENTRAL_SPIRE', 'ANIM_FRONT_DRAWER', 'ANIM_CROWN_PETAL_0']],
        ['workbench.glb', ['WORKBENCH']],
        ['micro_chamber.glb', ['MICRO_CHAMBER']],
    ]);

    for (const relGlb of expectedGlbs) {
        const repoRel = `static/games/reliquary-app/models/${relGlb}`;
        const fullPath = join(root, repoRel);
        assert.ok(existsSync(fullPath), `${repoRel} must exist`);
        assertNotGitIgnored(repoRel);

        const gltf = parseGlbJson(fullPath);
        assert.ok(Array.isArray(gltf.nodes) && gltf.nodes.length > 0, `${relGlb}: missing nodes`);
        assert.ok(Array.isArray(gltf.meshes) && gltf.meshes.length > 0, `${relGlb}: missing meshes`);
        assert.ok(
            (gltf.extensionsUsed || []).includes('KHR_draco_mesh_compression'),
            `${relGlb}: expected Draco mesh compression`,
        );
        for (const buf of gltf.buffers || []) {
            assert.equal(buf.uri, undefined, `${relGlb}: external buffer URI not allowed`);
        }
        for (const img of gltf.images || []) {
            assert.equal(img.uri, undefined, `${relGlb}: external image URI not allowed`);
            assert.equal(img.mimeType, 'image/webp', `${relGlb}: expected WebP embedded image`);
        }

        for (const expectedNode of requiredNodes.get(relGlb) || []) {
            assert.ok(
                gltf.nodes.some(n => n.name === expectedNode),
                `${relGlb}: missing key node ${expectedNode}`,
            );
        }
    }
});
