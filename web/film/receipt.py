"""The receipt at the end of "One job": a small enamel printer, the front of which is exactly the page's dark panel.

  blender -b --python receipt.py -- still out.png 0.2 1.0 2.5      seconds
  blender -b --python receipt.py -- seq outdir                     44 frames printing, then 60 of window light crossing it
"""
import bpy, math, os, sys
from mathutils import Vector
HERE = os.path.dirname(os.path.abspath(__file__)); argv = sys.argv[sys.argv.index('--') + 1:]
RES, SAMPLES = float(os.environ.get('RES', 1)), int(os.environ.get('SAMPLES', 80))
lin = lambda h: [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))]
# one unit is 100 CSS px. The frame is 7.2 wide and 8.6 tall; the printer's front stands 0.45 above its lower edge.
FW, FH, FOOT = 7.2, 8.6, .45
SW, SH, SD, SR = 5.2, 1.1, 2.3, .2
PW, PL = 4.1, 6.7
PRINT, LOOP, FPS = 44, 60, (22, 20)

bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; C = bpy.context.collection
def mat(name, color, rough, spec=.5, coat=0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Specular IOR Level'].default_value = spec; b.inputs['Coat Weight'].default_value = coat; return m
def obj(name, v, f, m=None):
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], f); me.update(); o = bpy.data.objects.new(name, me); C.objects.link(o)
    if m: me.materials.append(m)
    return o

# ---------- the printer ----------
def outline(w, h, r, n=12): return [(sx * (w / 2 - r) + r * math.cos(a), sy * (h / 2 - r) + r * math.sin(a)) for sx, sy, q in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)) for a in [(q + k / n) * math.pi / 2 for k in range(n + 1)]]
o = outline(SW, SH, SR); n = len(o); enamel = mat('enamel', [a * b for a, b in zip(lin('#0b2e3a'), (0, 1.15, 1.37))], .36, .12)
body = obj('body', [(x, 0, z + SH / 2) for x, z in o] + [(x, SD, z + SH / 2) for x, z in o], [tuple(range(n)), tuple(reversed(range(n, 2 * n)))] + [((i + 1) % n, i, n + i, n + (i + 1) % n) for i in range(n)], enamel)
for p in body.data.polygons: p.use_smooth = len(p.vertices) == 4
SY = .95
cut = obj('cut', [(x, SY + y, z) for z in (SH - .5, SH + .3) for x, y in ((-PW / 2 - .1, -.07), (PW / 2 + .1, -.07), (PW / 2 + .1, .07), (-PW / 2 - .1, .07))], [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat('dark', (0, 0, 0), .9)); cut.hide_render = True
bo = body.modifiers.new('slot', 'BOOLEAN'); bo.object = cut; bo.solver = 'EXACT'
bv = body.modifiers.new('edge', 'BEVEL'); bv.width = .035; bv.segments = 4; bv.limit_method = 'ANGLE'; bv.angle_limit = math.radians(50)
def label(text, x, align, size=.2, color='#f3f9f6'):
    cu = bpy.data.curves.new(text, 'FONT'); cu.body = text; cu.font = bpy.data.fonts.load(os.path.join(HERE, 'RedHatMono-500.ttf')); cu.size = size; cu.align_x = align; cu.align_y = 'CENTER'; cu.extrude = .003
    t = bpy.data.objects.new(text, cu); t.location = (x, -.004, SH / 2); t.rotation_euler = (math.pi / 2, 0, 0); m = mat('ink ' + text, lin(color), .6, .2); cu.materials.append(m)
    b = m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value = (*lin(color), 1); b.inputs['Emission Strength'].default_value = .55; C.objects.link(t)
label('python train.py', -SW / 2 + .36, 'LEFT', .25); label('Done', SW / 2 - .36, 'RIGHT', .25, '#8cc5d4')

# ---------- the paper ----------
NX, NU = 136, 180
m = mat('paper', (1, 1, 1), .62, .25); nt = m.node_tree; b = nt.nodes['Principled BSDF']; tx = nt.nodes.new('ShaderNodeTexImage'); tx.image = bpy.data.images.load(os.path.join(HERE, 'receipt.png')); tx.interpolation = 'Cubic'; tx.extension = 'EXTEND'
nt.links.new(tx.outputs[0], b.inputs['Base Color'])
sep = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tx.outputs[0], sep.inputs[0]); df = nt.nodes.new('ShaderNodeMath'); df.operation = 'SUBTRACT'; nt.links.new(sep.outputs[0], df.inputs[0]); nt.links.new(sep.outputs[2], df.inputs[1])
gl = nt.nodes.new('ShaderNodeMath'); gl.operation = 'MULTIPLY'; gl.use_clamp = True; gl.inputs[1].default_value = .3; nt.links.new(df.outputs[0], gl.inputs[0]); b.inputs['Emission Color'].default_value = (*lin('#ffdd00'), 1); nt.links.new(gl.outputs[0], b.inputs['Emission Strength'])
tr = nt.nodes.new('ShaderNodeBsdfTranslucent'); mx = nt.nodes.new('ShaderNodeMixShader'); mx.inputs[0].default_value = .14; nt.links.new(tx.outputs[0], tr.inputs[0])
nt.links.new(b.outputs[0], mx.inputs[1]); nt.links.new(tr.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], nt.nodes['Material Output'].inputs[0])
idx = lambda i, j: j * (NX + 1) + i
paper = obj('paper', [(0, 0, 0)] * ((NX + 1) * (NU + 1)), [(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)) for j in range(NU) for i in range(NX)], m)
uv = paper.data.uv_layers.new()
for p in paper.data.polygons:
    p.use_smooth = True
    for li in p.loop_indices: v = paper.data.loops[li].vertex_index; uv.data[li].uv = ((v % (NX + 1)) / NX, 0)
TEETH = 34
def pose(t):
    """t in seconds: the paper feeds line by line until PRINT / FPS[0], then only the air moves it."""
    T = PRINT / FPS[0]; k = min(1, t / T); lines = 16; s = k * lines; i = math.floor(s); f = s - i
    fed = min(1, (i + (lambda q: q * q * (3 - 2 * q))(min(1, f / .62))) / lines); L = .04 + (PL - .04) * fed
    calm = min(1, k ** 2); shake = (1 - k) * 1.1 * math.sin(t * 34) if t < T else 0
    q = max(0, min(1, (t - T) / (LOOP / FPS[1]))); pass_ = q * q * (3 - 2 * q); breath = math.sin(math.pi * q) ** 2       # still at both ends, so it can wait as long as it likes
    air = 2.2 * breath; twist = calm * 6 - 2.2 * breath
    blinds.location.x = -6 + 12 * pass_
    z, y, du = SH - .35, SY, (L + .35) / NU; co = []
    for j in range(NU + 1):
        u = j * du; q = max(0, u - .35); h = q / PL
        a = math.radians(9 * min(1, q / .6) - 52 * h ** 2.4 + (air + shake) * (q / max(L, .01)) ** 1.6 * min(1, L / 3))
        if j: z += math.cos(a) * du; y += math.sin(a) * du
        tw = math.radians(twist) * h
        for i2 in range(NX + 1):
            x = (i2 / NX - .5) * PW; e = 0
            if j == NU: e = -.07 * abs(((i2 / NX * TEETH) % 1) * 2 - 1)
            co += [x * math.cos(tw), y + x * math.sin(tw) + .22 * h * (2 * x / PW) ** 2, z + e]
    paper.data.vertices.foreach_set('co', co)
    top = 1; l = uv.data
    v = [0] * (2 * len(l))
    for li, lp in enumerate(paper.data.loops):
        vi = lp.vertex_index; j = vi // (NX + 1); v[2 * li] = (vi % (NX + 1)) / NX; v[2 * li + 1] = 1 - (L + .35) * (1 - j / NU) / PL
    l.foreach_set('uv', v); paper.data.update()

# ---------- light and camera ----------
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (*lin('#e8f1ee'), 1); w.node_tree.nodes['Background'].inputs[1].default_value = .42
def area(loc, to, size, power, color='#ffffff'):
    l = bpy.data.lights.new('a', 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.energy = power; l.color = lin(color); q = bpy.data.objects.new('a', l); q.location = loc; q.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); C.objects.link(q)
area((-7, -8, 12), (0, 1, 4), (.45, .45), 1500, '#fff6ea'); area((8, -5, 5), (0, 1, 3), (3, 7), 190, '#d5ecf2'); area((2, 9, 10), (0, 1, 4), (6, 3), 420)
blinds = bpy.data.objects.new('blinds', None); C.objects.link(blinds); dark = mat('blind', (.02, .05, .06), .9, 0)
for i in range(5):
    x = (i - 2) * .8 - 2.9; s_ = obj(f'blade{i}', [(x, -2.6, 2), (x + .4, -2.6, 2), (x + .4, -2.6, 14), (x, -2.6, 14)], [(0, 1, 2, 3)], dark); s_.parent = blinds; s_.visible_camera = s_.visible_glossy = s_.visible_diffuse = False
cam = bpy.data.cameras.new('c'); q = bpy.data.objects.new('c', cam); C.objects.link(q); S.camera = q; cam.sensor_fit = 'HORIZONTAL'; cam.sensor_width = 36; D = 30; cam.lens = 36 * D / FW; CZ = 8.2
q.location = (0, -D, CZ); q.rotation_euler = (math.pi / 2, 0, 0); cam.shift_y = (FH / 2 - FOOT - CZ) / FW; cam.clip_end = 200
S.render.engine = 'CYCLES'; pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices(); [setattr(d, 'use', True) for d in pr.devices]
cy = S.cycles; cy.device = 'GPU'; cy.samples = SAMPLES; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .02; cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'; cy.max_bounces = 5
S.render.film_transparent = True; S.view_settings.view_transform = 'Standard'; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA'; S.render.use_persistent_data = True
S.render.resolution_x, S.render.resolution_y = int(FW * 170 * RES), int(FH * 170 * RES)
def shoot(path, t): pose(t); S.render.filepath = path; bpy.ops.render.render(write_still=True)
if argv[0] == 'slips':                                                                    # out.png, out-night.png
    for q in list(bpy.data.objects):
        if q.type in ('FONT',) or q.name in ('body', 'cut'): bpy.data.objects.remove(q)
    for li in list(nt.links):
        if li.from_node == tx: nt.links.remove(li)
    SW_, SH_ = 2.22, 3.12; NXs, NYs = 60, 60; gy = lambda x, z: .05 * math.sin(z * 1.1 + .6) + .07 * (x / SW_ * 2) ** 2
    vs = [((i / NXs - .5) * (SW_ - .06), gy((i / NXs - .5) * SW_, j / NYs * SH_), j / NYs * (SH_ - .06) - (.05 * abs(((i / NXs * 20) % 1) * 2 - 1) if j == NYs else 0)) for j in range(NYs + 1) for i in range(NXs + 1)]
    sl = obj('slip', vs, [(j * (NXs + 1) + i, j * (NXs + 1) + i + 1, (j + 1) * (NXs + 1) + i + 1, (j + 1) * (NXs + 1) + i) for j in range(NYs) for i in range(NXs)], m); [setattr(p_, 'use_smooth', True) for p_ in sl.data.polygons]
    bpy.data.objects.remove(paper); blinds.location.x = 40; w.node_tree.nodes['Background'].inputs[1].default_value = .6; cam.lens = 36 * D / SW_; cam.shift_y = 0; S.camera.location = (0, -D, SH_ / 2); S.render.resolution_x, S.render.resolution_y = 444, 624
    for name, col in (('', '#fdfefd'), ('-night', '#0b3a4b')):
        for n_, k_ in ((b, 'Base Color'), (tr, 'Color')): n_.inputs[k_].default_value = (*lin(col), 1)
        S.render.filepath = argv[1].replace('.png', name + '.png'); bpy.ops.render.render(write_still=True)
elif argv[0] == 'still':
    for a in argv[2:]: shoot(argv[1].replace('.png', f'-{a}.png'), float(a))
else:
    for i in range(PRINT + LOOP):
        f = f'{argv[1]}/{i:03d}.png'
        if not os.path.exists(f): shoot(f, i / FPS[0] if i < PRINT else PRINT / FPS[0] + (i - PRINT) / FPS[1])
