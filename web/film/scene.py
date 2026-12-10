"""The shot between the hero and the year: one room, rendered in Cycles.

The back wall is the hero's window: 48 slats across one day, lit by the recorded forecast. The floor is the past year:
one row of 24 blocks per day, newest at the window, block height = grams of CO2e per kWh. Seen from straight above,
the floor is the live chart.

  blender -b --python scene.py -- still out.png 0.4            one frame at p = 0.4
  blender -b --python scene.py -- seq outdir 120               a sequence
Env: PORTRAIT=1, RES=0.5 (scale), SAMPLES=32
"""
import bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'src')
PORTRAIT = os.environ.get('PORTRAIT') == '1'
RES = float(os.environ.get('RES', 1)); SAMPLES = int(os.environ.get('SAMPLES', 96))
argv = sys.argv[sys.argv.index('--') + 1:]

def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c]
NIGHT, BASE, SKY, PALE, CLEAN, INK, PAGE = map(lin, ('#00384b', '#00506a', '#8cc5d4', '#eaf6f3', '#ffdd00', '#0b2e3a', '#f3f9f6'))

year = json.load(open(f'{SRC}/landing/data/year.json'))['days']
fc = [s['predicted_gco2_kwh'] for s in json.load(open(f'{SRC}/api/recorded-forecast.json'))['slots']]

chart = json.load(open(os.path.join(HERE, 'ramp.json')))                              # written by ramp.mjs: the live chart's 256 colours and its range
TONES = np.array([lin(c) for c in chart['tones']])

# ---------- sizes: the wall is 24 wide (one unit = one hour), the floor 365 rows deep ----------
W, H, LIFT = 24.0, 24.0, 1.75        # LIFT: where the hero's bottom edge meets the wall, above the blocks
ROW = 0.155                       # depth of one day
DEPTH = ROW * 365
TALL = 1.5                        # height of the dirtiest hour

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; C = bpy.context.collection

def mat(name, color=(0, 0, 0), rough=.5, emit=None, strength=0, spec=.5, coat=0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Specular IOR Level'].default_value = spec; b.inputs['Coat Weight'].default_value = coat
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = strength
    return m

def mesh(name, v, f, m=None, colors=None):
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], f); me.update(); o = bpy.data.objects.new(name, me); C.objects.link(o)
    if m: me.materials.append(m)
    if colors is not None:
        a = me.color_attributes.new('col', 'FLOAT_COLOR', 'CORNER'); a.data.foreach_set('color', np.asarray(colors, 'f').ravel())
    return o

# ---------- the window: an emissive picture of the day, behind real slats ----------
lo, hi = min(fc), max(fc); clean = np.array([(hi - g) / (hi - lo) for g in fc])
avg = [sum(fc[i:i + 4]) / 4 for i in range(93)]; best = int(np.argmin(avg)); FROM, TO = math.floor(best / 2) / 2, math.ceil((best + 4) / 2) / 2   # hours

def wall_picture(w=3840, h=1200):
    u = (np.arange(w) + .5) / w * 48; k = np.floor(u); f = u - k; y = (((np.arange(h) + .5) / h * H - LIFT) / 15)[:, None]      # y from the hero's bottom edge up
    x = (k + .5 + (f - .5) * (1 - 2.2 * np.abs(f - .5) ** 2) * 2.6) / 48                                        # each slat is a shallow lens
    c = np.interp(np.clip(x, 0, 1) * 96 - .5, np.arange(96), clean)[None, :]; ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
    top = .56 * (.2 + .8 * c ** 1.15); v = ss(top, top * .12 - .05, y) * (.12 + .88 * ss(.3, .95, c)) * (.9 + .16 * f)
    stops = np.array([0, .2, .46, .72, 1]); cols = np.array([lin(q) for q in ('#00384b', '#00506a', '#2f86a0', '#8cc5d4', '#eaf6f3')])
    rgb = np.stack([np.interp(v, stops, cols[:, k]) for k in range(3)], -1)
    img = bpy.data.images.new('wall', w, h, float_buffer=True); img.colorspace_settings.name = 'Linear Rec.709'
    img.pixels.foreach_set(np.concatenate([rgb, np.ones((h, w, 1))], -1).astype('f').ravel()); return img

m = bpy.data.materials.new('wall'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = wall_picture(); em = nt.nodes.new('ShaderNodeEmission'); em.inputs['Strength'].default_value = 1.0
out = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(tex.outputs[0], em.inputs[0]); nt.links.new(em.outputs[0], out.inputs[0])
w = mesh('wall', [(0, 0, 0), (W, 0, 0), (W, 0, H), (0, 0, H)], [(0, 1, 2, 3)], m)
uv = w.data.uv_layers.new(); [setattr(uv.data[i], 'uv', q) for i, q in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)])]

side = mat('side', (0, 0, 0), 1, [.5 * (a + b) for a, b in zip(NIGHT, BASE)], .8, spec=0)
for x0 in (-36, 24): mesh('side', [(x0, 0, 0), (x0 + 36, 0, 0), (x0 + 36, 0, H), (x0, 0, H)], [(0, 1, 2, 3)], side)
slat = mat('slat', BASE, .42, spec=.35)
for i in range(-72, 121):                                                                  # fins between the half hours
    x = i * .5; t = .018; d = .34
    mesh(f'fin{i}', [(x - t, -d, 0), (x + t, -d, 0), (x + t, 0, 0), (x - t, 0, 0), (x - t, -d, H), (x + t, -d, H), (x + t, 0, H), (x - t, 0, H)],
         [(0, 1, 5, 4), (1, 2, 6, 5), (3, 0, 4, 7), (4, 5, 6, 7)], slat)
OPEN_TOP = H
mesh('open', [(FROM, -.02, 0), (TO, -.02, 0), (TO, -.02, OPEN_TOP), (FROM, -.02, OPEN_TOP)], [(0, 1, 2, 3)], mat('open', (0, 0, 0), 1, CLEAN, 1, spec=0))

room = bpy.data.objects.new('room', None); C.objects.link(room)                       # the wall sinks away once the camera is above it
for q in list(bpy.data.objects):
    if q is not room: q.parent = room

# ---------- the floor: 8,760 blocks ----------
def ramp(g): return TONES[int(round(min(1, max(0, (g - chart['lo']) / (chart['hi'] - chart['lo']))) * 255))]
V, F, K, FL = [], [], [], []; YV, YF, YK, YQ = [], [], [], []
for d, row in enumerate(reversed(year)):                                            # d = 0 is the newest day, at the window
    known = [(g, i) for i, g in enumerate(row) if g is not None]; mn = min(known)[1]
    y1, y0 = -d * ROW - .6, -(d + 1) * ROW - .6
    for g, i in known:
        z = .12 + TALL * ((g - 100) / 404) ** 1.25; a, b = i + .02, i + .98; gap = ROW * .05; e = .022; yl = i == mn
        box = lambda a, b, y0, y1, z, e: [(a, y0, 0), (b, y0, 0), (b, y1, 0), (a, y1, 0), (a, y0, z - e), (b, y0, z - e), (b, y1, z - e), (a, y1, z - e), (a + e, y0 + e, z), (b - e, y0 + e, z), (b - e, y1 - e, z), (a + e, y1 - e, z)]
        vs = box(a, b, y0 + gap, y1 - gap, z, e); w = .8 * ROW if yl else 0; flat = box(a, b, max(y0 - w, -DEPTH - .6), min(y1 + w, -.6), .03 if yl else .02, 0)
        fs = [(8, 9, 10, 11), (4, 5, 9, 8), (5, 6, 10, 9), (6, 7, 11, 10), (7, 4, 8, 11), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        L, M, N, Q = (YV, YF, YK, YQ) if yl else (V, F, K, FL); n = len(L); L += vs; Q += flat; M += [tuple(n + q for q in f) for f in fs]
        N += [[*ramp(g), d / 365]] * 36
def flatten(o, co):
    o.shape_key_add(name='Basis'); k = o.shape_key_add(name='flat'); k.data.foreach_set('co', np.asarray(co, 'f').ravel()); return k
block = mat('block', (1, 1, 1), .36, spec=.5, coat=.2); nt = block.node_tree; a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'col'
for q in ('Base Color', 'Emission Color'): nt.links.new(a.outputs['Color'], nt.nodes['Principled BSDF'].inputs[q])
dm = nt.nodes.new('ShaderNodeVectorMath'); dm.operation = 'SCALE'; nt.links.new(a.outputs['Color'], dm.inputs[0])
blocks = mesh('blocks', V, F, block, K); flat1 = flatten(blocks, FL)
glow = mat('glow', (.02, .02, .01), .36, CLEAN, 1, spec=.12); nt = glow.node_tree; b = nt.nodes['Principled BSDF']; a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'col'
reach = nt.nodes.new('ShaderNodeValue'); reach.name = 'reach'; mp = nt.nodes.new('ShaderNodeMapRange'); mp.interpolation_type = 'SMOOTHSTEP'
sub = nt.nodes.new('ShaderNodeMath'); sub.operation = 'SUBTRACT'; nt.links.new(reach.outputs[0], sub.inputs[0]); nt.links.new(a.outputs['Alpha'], sub.inputs[1])
mp.inputs['From Min'].default_value = 0; mp.inputs['From Max'].default_value = .06; mp.inputs['To Min'].default_value = 0; mp.inputs['To Max'].default_value = 1
nt.links.new(sub.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], b.inputs['Emission Strength'])
mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; nt.links.new(mp.outputs[0], mx.inputs[0]); nt.links.new(a.outputs['Color'], mx.inputs[6]); mx.inputs[7].default_value = (0, 0, 0, 1); nt.links.new(mx.outputs[2], b.inputs['Base Color'])
yellow = mesh('yellow', YV, YF, glow, YK); flat2 = flatten(yellow, YQ)
ground = mat('ground', NIGHT, .35, PAGE, 0, spec=.4)
mesh('ground', [(-160, -220, 0), (184, -220, 0), (184, 160, 0), (-160, 160, 0)], [(0, 1, 2, 3)], ground)

# ---------- the job: a small enamel tag ----------
def rounded(w, h, r, n=8):
    return [(sx * (w / 2 - r) + r * math.cos(a), sy * (h / 2 - r) + r * math.sin(a)) for sx, sy, q in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)) for a in [(q + k / n) * math.pi / 2 for k in range(n + 1)]]
TW, TH, TT = 2.1, .7, .085
o = rounded(TW, TH, .16); n = len(o)
tag = mesh('tag', [(x, y, -TT / 2) for x, y in o] + [(x, y, TT / 2) for x, y in o], [tuple(reversed(range(n))), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], mat('tag', lin('#0b2e3a'), .5, spec=.22, coat=0))
bv = tag.modifiers.new('b', 'BEVEL'); bv.width = .018; bv.segments = 3; bv.limit_method = 'ANGLE'
cu = bpy.data.curves.new('t', 'FONT'); cu.body = 'train.py'; cu.font = bpy.data.fonts.load(os.path.join(HERE, 'RedHatMono-500.ttf')); cu.size = .39; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.extrude = .006
tx = bpy.data.objects.new('t', cu); tx.parent = tag; tx.location = (0, 0, TT / 2 + .004); cu.materials.append(mat('ink', PAGE, .5, PAGE, .75)); C.objects.link(tx)

# ---------- light: the window does the work; a soft overhead comes up for the view from above ----------
world = bpy.data.worlds.new('w'); S.world = world; world.use_nodes = True; bg = world.node_tree.nodes['Background']; bg.inputs[0].default_value = (*BASE, 1)
def area(name, loc, rot, size, power, color):
    l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.energy = power; l.color = color
    o = bpy.data.objects.new(name, l); o.location = loc; o.rotation_euler = rot; o.visible_camera = False; C.objects.link(o); return l
spill = area('spill', ((FROM + TO) / 2, -.5, 4.2), (math.radians(62), 0, 0), (1.5, 7), 900, lin('#ffe45c'))
day = area('day', (12.5, -.6, 6), (math.radians(60), 0, 0), (9, 9), 2600, lin('#f3ebdc'))
top = area('top', (12, -DEPTH / 2, 60), (0, 0, 0), (60, 90), 0, (1, 1, 1))

def only(light, names):                                                             # light linking: the wall lights itself, the tag has its own key
    col = bpy.data.collections.new(light.name); [col.objects.link(bpy.data.objects[q]) for q in names]
    next(o for o in bpy.data.objects if o.data == light).light_linking.receiver_collection = col
key = area('key', (9.5, -14, 9), (math.radians(52), 0, math.radians(-14)), (5, 3), 520, lin('#dff1f4'))
only(spill, ['blocks', 'ground']); only(day, ['blocks', 'ground']); only(top, ['blocks', 'ground', 'tag', 't']); only(key, ['tag', 't'])

# ---------- camera ----------
cam = bpy.data.cameras.new('cam'); cam.clip_end = 600; cam.clip_start = .05; co = bpy.data.objects.new('cam', cam); C.objects.link(co); S.camera = co
cam.sensor_fit = 'HORIZONTAL'; cam.sensor_width = 36
ASPECT = (1080, 1920) if PORTRAIT else (1920, 1200)
smooth = lambda a, b, x: (lambda t: t * t * t * (t * (6 * t - 15) + 10))(min(1, max(0, (x - a) / (b - a))))
mix = lambda a, b, t: a + (b - a) * t
MID = (FROM + TO) / 2

# keys: p, eye, target, up roll (deg), lens
KEYS = [
    (0.00, (12.0, -33.0, 7.5 + LIFT), (12.0, 0, 7.5 + LIFT), 0, 49.5),
    (0.25, (13.6, -14.0, 3.3), (12.4, -2.0, 2.1), 0, 34),
    (0.44, (13.9, -17.0, 5.0), (12.0, -6.5, 1.0), 0, 30),
    (0.70, (12.9, -36.0, 36.0), (12.0, -24.0, 0), 32, 33),
    (1.00, (12.0, -DEPTH / 2 - .6, 190.0), (12.0, -DEPTH / 2 - .6, 0), 90, 111),
]
def hermite(p):
    ks = KEYS; i = max(0, min(len(ks) - 2, next((j for j in range(len(ks) - 1) if p <= ks[j + 1][0]), len(ks) - 2)))
    flat = lambda k: np.array([*k[1], *k[2], k[3], math.log(k[4])], float)
    P = [flat(k) for k in ks]; T = [k[0] for k in ks]
    def tan(j):
        if j in (0, len(ks) - 1): return np.zeros(8)
        a, b = (P[j] - P[j - 1]) / (T[j] - T[j - 1]), (P[j + 1] - P[j]) / (T[j + 1] - T[j])
        return np.where(a * b > 0, 2 * a * b / np.where(a + b == 0, 1, a + b), 0)                       # monotone: no overshoot
    h = T[i + 1] - T[i]; t = (p - T[i]) / h
    return (2*t**3 - 3*t*t + 1) * P[i] + (t**3 - 2*t*t + t) * h * tan(i) + (-2*t**3 + 3*t*t) * P[i + 1] + (t**3 - t*t) * h * tan(i + 1)

def pose(p):
    # the tag hangs in the light, tips off, drops, then glides out along the noon line; it lies down as the camera rises
    b, c = smooth(.06, .22, p), smooth(.16, .56, p)
    x = mix(MID, 12.5, b) - 1.35 * c; y = -.62 - 1.2 * b - 7.2 * c
    tag.location = (x, y, mix(LIFT + 1.2, 1.3, b) + .35 * math.sin(math.pi * smooth(.02, .22, p)) + .18 * math.sin(math.pi * c) - .3 * smooth(.45, .62, p) - 1.6 * smooth(.6, .7, p))
    lean = mix(90, 58, smooth(.04, .2, p)); lean = mix(lean, 0, smooth(.4, .7, p))
    tag.rotation_euler = (math.radians(lean), math.radians(7 * math.sin(2 * math.pi * smooth(.03, .5, p))), math.radians(9 * math.sin(math.pi * smooth(.1, .6, p))))
    k = hermite(p); eye, tgt = Vector(k[:3]), Vector(k[3:6]); f = (tgt - eye).normalized()
    up = Vector((0, 0, 1)); up = (up * (1 - smooth(.5, .9, p)) + Vector((0, 1, 0)) * smooth(.5, .9, p))
    r = f.cross(up).normalized(); u = r.cross(f); a = math.radians(0 if PORTRAIT else k[6])              # the picture turns clockwise
    r2, u2 = r * math.cos(a) + u * -math.sin(a) * -1, u * math.cos(a) - r * math.sin(a)
    co.matrix_world = Matrix(((r2.x, u2.x, -f.x, eye.x), (r2.y, u2.y, -f.y, eye.y), (r2.z, u2.z, -f.z, eye.z), (0, 0, 0, 1)))
    cam.lens = math.exp(k[7]); cam.dof.use_dof = True; cam.dof.focus_distance = max(1, (tag.location - eye).dot(f)) if p < .6 else 40
    near = smooth(.04, .2, p) * (1 - smooth(.42, .6, p)); cam.dof.aperture_fstop = 1 / (1 / 400 + near * 1 / .085)
    room.scale.z = max(1e-4, 1 - smooth(.5, .68, p))
    for q in room.children: q.hide_render = p > .679
    sink = smooth(.74, .95, p); flat1.value = sink; flat2.value = sink
    dawn = smooth(.54, .9, p); ge = ground.node_tree.nodes['Principled BSDF']                            # night, sky, then the page's own ground
    tone = [float(np.interp(dawn, [0, .3, .62, 1], [q[j] for q in (NIGHT, BASE, SKY, PAGE)])) for j in range(3)]
    lit = smooth(.5, .62, p); ge.inputs['Emission Color'].default_value = (*tone, 1); ge.inputs['Emission Strength'].default_value = lit
    ge.inputs['Base Color'].default_value = (*[v * (1 - lit) for v in NIGHT], 1); ge.inputs['Specular IOR Level'].default_value = .4 * (1 - lit)
    pure = smooth(.7, .95, p); bl = block.node_tree.nodes['Principled BSDF']; bl.inputs['Emission Strength'].default_value = pure; top_dim = 1 - pure
    for lk in list(block.node_tree.links):
        if lk.to_socket.name == 'Base Color': block.node_tree.links.remove(lk)
    dm.inputs['Scale'].default_value = top_dim; block.node_tree.links.new(dm.outputs[0], bl.inputs['Base Color'])
    bl.inputs['Specular IOR Level'].default_value = .45 * (1 - dawn); bl.inputs['Coat Weight'].default_value = .15 * (1 - dawn)
    spill.energy = mix(900, 0, smooth(.55, .74, p))
    reach.outputs[0].default_value = mix(-.03, 1.1, smooth(.16, .74, p) ** 1.7)
    top.energy = mix(0, 62000, smooth(.55, .95, p)); day.energy = mix(3600, 0, smooth(.55, .74, p)); bg.inputs[1].default_value = mix(1.1, .9, smooth(.5, 1, p))

# ---------- render ----------
S.render.engine = 'CYCLES'; pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices(); [setattr(d, 'use', True) for d in pr.devices]
cy = S.cycles; cy.device = 'GPU'; cy.samples = SAMPLES; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .03; cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'
cy.max_bounces = 5; cy.diffuse_bounces = 3; cy.glossy_bounces = 3; cy.caustics_reflective = cy.caustics_refractive = False
S.render.use_persistent_data = True; S.view_settings.view_transform = 'Standard'; S.render.image_settings.file_format = 'PNG'
S.render.resolution_x, S.render.resolution_y = (int(v * RES) for v in ASPECT)
def shoot(path, p): pose(p); S.render.filepath = path; bpy.ops.render.render(write_still=True)
if argv[0] == 'still':
    for q in argv[2:]: shoot(argv[1].replace('.png', f'-{q}.png'), float(q))
elif argv[0] == 'seq':
    n = int(argv[2]); a, b = (int(argv[3]), int(argv[4])) if len(argv) > 4 else (0, n)
    for i in sorted(range(a, b), key=lambda i: (i % 4 > 0, i % 2 > 0, i)):                            # a rough cut first, then the frames between
        f = f'{argv[1]}/{i:03d}.png'
        if not os.path.exists(f): shoot(f, i / (n - 1))
