"""LP の画面一覧で、カメラの映像と写真の代わりにはめ込む風景を作る（numpy と Pillow だけで描く）。

python3 scripts/lp-screens/sample_photos.py で scripts/lp-screens/samples/ に書き出す。
GM のお題は「夕方の湖と山、水辺の赤い小屋」。プレイヤーの写真は同じ景色を少しずらしたものと、ちがう景色。
"""

import os
import sys

import numpy as np
from PIL import Image, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples")


def fbm1(n, seed, octaves=6, base=4):
    """1 次元のなめらかなノイズ（-1〜1 くらい）。"""
    rng = np.random.default_rng(seed)
    x = np.linspace(0, 1, n)
    out = np.zeros(n)
    amp, freq, total = 1.0, base, 0.0
    for _ in range(octaves):
        pts = rng.uniform(-1, 1, freq + 2)
        xp = np.linspace(0, 1, freq + 2)
        out += amp * np.interp(x, xp, pts)
        total += amp
        amp *= 0.5
        freq *= 2
    return out / total


def fbm2(h, w, seed, octaves=6, base=3):
    """2 次元のなめらかなノイズ（0〜1）。小さな乱数の画像を拡大して重ねる。"""
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w))
    amp, total = 1.0, 0.0
    for o in range(octaves):
        gh, gw = base * 2**o + 1, int(base * 2**o * w / h) + 1
        g = rng.uniform(0, 1, (gh, gw)).astype(np.float32)
        img = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        out += amp * np.asarray(img, dtype=np.float32) / 255
        total += amp
        amp *= 0.5
    return out / total


def lerp(a, b, t):
    return a + (b - a) * t


def col(hexs):
    hexs = hexs.lstrip("#")
    return np.array([int(hexs[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def lake(w, h, seed=1, shift=0.0, horizon=0.56, hut=0.68, time="evening"):
    """夕方の湖。shift で横に、horizon で水平線の高さを動かす（撮る位置のちがい）。hut は小屋の横位置（None で無し）。"""
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    hy = int(h * horizon)
    if time == "evening":
        top, mid, low = col("#4f6fb0"), col("#e9a88a"), col("#ffd9a0")
        sun = np.array([0.32 - shift * 0.5, horizon - 0.12])
    else:
        top, mid, low = col("#5d93d8"), col("#a9cdeb"), col("#e6f0f4")
        sun = np.array([0.8 - shift * 0.5, 0.08])
    t = np.clip(y / horizon, 0, 1)
    sky = np.where(
        t[..., None] < 0.6,
        lerp(top, mid, (t / 0.6)[..., None]),
        lerp(mid, low, ((t - 0.6) / 0.4)[..., None]),
    ) * np.ones((1, w, 1))
    # 雲
    cl = np.asarray(
        Image.fromarray((fbm2(h, w // 3, seed + 10, base=3) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC),
        dtype=np.float32,
    ) / 255
    cl = np.clip((cl - 0.5) * 2.6, 0, 1) * np.clip(1.1 - t * 1.0, 0, 1)
    cloud = col("#fff1e6") if time == "evening" else col("#ffffff")
    sky = lerp(sky, cloud * np.ones_like(sky), (cl * 0.55)[..., None])
    # 太陽のにじみ
    d = np.sqrt(((x - sun[0]) * w / h) ** 2 + (y - sun[1]) ** 2)
    glow = np.exp(-d * 7) * 0.8 + np.exp(-d * 40) * 0.9
    sky = sky + glow[..., None] * col("#fff0c8") * 0.55
    img = sky.copy()

    # 山を 3 枚。遠いほど空の色に寄せ、斜面の向きで明るさを変える
    xs = shift + np.linspace(0, w / h * 0.75, w)
    layers = [
        (0.24, 0.05, col("#8a86a8"), 0.55, 6, True),
        (0.13, 0.03, col("#4d5a78"), 0.32, 9, False),
        (0.05, 0.012, col("#2c3a45"), 0.12, 14, False),
    ]
    for i, (height, base, c, haze, oct_base, snow) in enumerate(layers):
        n = fbm1(4096, seed * 7 + i, base=oct_base, octaves=8)
        n = 1 - np.abs(n) * 1.6  # 尾根をとがらせる
        ridge = np.interp(xs / 3.0, np.linspace(0, 1, 4096), n)
        top_y = horizon - base - height * np.clip(ridge, 0, 1.2)
        mask = (y >= top_y[None, :]) & (y < horizon)
        k = np.exp(-np.linspace(-3, 3, 61) ** 2)
        slope = np.convolve(np.pad(np.gradient(top_y) * h, 30, mode="edge"), k / k.sum(), mode="valid")[None, :]
        tex = fbm2(h, w, seed + 30 + i, base=10, octaves=5)
        depth_in = np.clip((y - top_y[None, :]) / height, 0, 1)
        light = np.clip(0.95 - slope * 0.9 * np.exp(-depth_in * 2) - depth_in * 0.25 + (tex - 0.5) * 0.4, 0.5, 1.25)
        mc = lerp(c, low, haze)
        layer = mc[None, None, :] * light[..., None]
        if snow:
            cap = (depth_in < 0.18 + (tex - 0.5) * 0.25) & (ridge[None, :] > 0.6)
            layer = np.where(cap[..., None], lerp(col("#f4ece6"), low, 0.2) * light[..., None], layer)
        img = np.where(mask[..., None], layer, img)

    # 水辺の木（針葉樹のシルエット）
    rng = np.random.default_rng(seed + 99)
    trees = np.zeros((h, w), dtype=bool)
    band = np.zeros((h, w), dtype=bool)
    band |= (y > horizon - 0.012) & (y < horizon)
    trees |= band
    for _ in range(int(w / 5)):
        tx = rng.uniform(-0.05, 1.05)
        th = rng.uniform(0.02, 0.075) * (1.3 if abs(tx - 0.15) < 0.15 else 1.0)
        tw = th * 0.35 * h / w
        inside = (y > horizon - th) & (y < horizon) & (np.abs(x - tx) < tw * (y - (horizon - th)) / th)
        trees |= inside
    img = np.where(trees[..., None], col("#1d2a2a")[None, None, :] * 0.9, img)

    # 赤い小屋と桟橋
    if hut is not None:
        hx = hut - shift * 0.8
        hw, hh = 0.07 * h / w, 0.045
        body = (np.abs(x - hx) < hw / 2) & (y > horizon - hh) & (y < horizon + 0.004)
        roof = (y > horizon - hh - 0.03) & (y <= horizon - hh) & (
            np.abs(x - hx) < (hw / 2 + 0.008) * ((y - (horizon - hh - 0.03)) / 0.03)
        )
        door = (np.abs(x - hx + hw * 0.15) < hw * 0.12) & (y > horizon - hh * 0.6) & (y < horizon)
        pier = (x > hx - hw * 0.2) & (x < hx + hw * 2.6) & (y > horizon + 0.002) & (y < horizon + 0.009)
        img = np.where(body[..., None], col("#c0392b")[None, None, :] * (0.85 + 0.15 * np.clip((x - hx) / hw + 0.5, 0, 1))[..., None], img)
        img = np.where(roof[..., None], col("#3b2b2b")[None, None, :], img)
        img = np.where(door[..., None], col("#f3e3c3")[None, None, :] * 0.9, img)
        img = np.where(pier[..., None], col("#6b4a33")[None, None, :], img)

    # 湖：水平線より上を上下に返し、横の揺れをつけて暗く
    below = np.arange(hy, h)
    src = np.clip(2 * hy - below, 0, hy - 1)
    wave = fbm2(h - hy, w, seed + 50, base=8, octaves=4)
    ripple = ((wave - 0.5) * 30 * (1 + (below - hy)[:, None] / (h - hy) * 2)).astype(int)
    cols = np.clip(np.arange(w)[None, :] + ripple, 0, w - 1)
    refl = img[src[:, None], cols]
    depth = ((below - hy) / max(1, h - hy))[:, None, None]
    water = lerp(refl * 0.78, col("#1e2f45") * np.ones_like(refl), depth * 0.55)
    streak = (np.sin(np.arange(h - hy)[:, None] * 0.9 + wave * 20) > 0.93) * np.exp(
        -np.abs(np.arange(w)[None, :] / w - sun[0]) * 9
    )
    water = water + streak[..., None] * col("#fff1d0") * 0.35
    img[hy:] = water

    # 手前の草（左下）
    gx = fbm1(w, seed + 77, base=20)
    gtop = 1 - (0.06 + 0.05 * (gx * 0.5 + 0.5)) * np.clip(1.4 - x[0] * 2.2, 0, 1)
    gmask = y > gtop[None, :]
    img = np.where(gmask[..., None], col("#2e4a24")[None, None, :] * (0.7 + 0.5 * fbm2(h, w, seed + 5, base=30, octaves=2))[..., None], img)
    return finish(img)


def meadow(w, h, seed=3):
    """ちがう景色：昼の野原と一本の木。"""
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    horizon = 0.5
    sky = lerp(col("#4d8fe0"), col("#cfe6f7"), np.clip(y / horizon, 0, 1)[..., None]) * np.ones((1, w, 1))
    cl = np.clip((fbm2(h, w, seed, base=2) - 0.5) * 3, 0, 1)
    sky = lerp(sky, np.full_like(sky, 255), (cl * 0.9)[..., None])
    n = fbm1(w, seed + 1, base=3)
    hill = horizon - 0.06 * (n * 0.5 + 0.5)
    g = fbm2(h, w, seed + 2, base=12, octaves=4)
    grass = lerp(col("#7fb24a"), col("#3c6b28"), np.clip((y - horizon) * 2, 0, 1)[..., None]) * (0.75 + 0.45 * g)[..., None]
    img = np.where((y > hill[None, :])[..., None], grass, sky)
    tx = 0.62
    trunk = (np.abs(x - tx) < 0.012) & (y > 0.33) & (y < 0.5)
    cn = fbm2(h, w, seed + 4, base=10, octaves=3)
    crown = ((x - tx) * w / h) ** 2 / 0.018 + (y - 0.3) ** 2 / 0.012 < 0.75 + cn * 0.5
    img = np.where(trunk[..., None], col("#4b3424")[None, None, :], img)
    img = np.where(crown[..., None], col("#2f5f23")[None, None, :] * (0.7 + 0.6 * cn)[..., None], img)
    return finish(img)


def street(w, h, seed=5):
    """ちがう景色：昼の白い壁と青いドア。"""
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    n = fbm2(h, w, seed, base=20, octaves=4)
    img = col("#efe8dc")[None, None, :] * (0.88 + 0.2 * n)[..., None] * np.ones((h, w, 1))
    img = np.where((y > 0.82)[..., None], col("#9c9387")[None, None, :] * (0.8 + 0.3 * n)[..., None], img)
    door = (np.abs(x - 0.45) < 0.13) & (y > 0.3) & (y < 0.82)
    img = np.where(door[..., None], col("#2d5fa8")[None, None, :] * (0.85 + 0.2 * n)[..., None], img)
    pot = ((x - 0.75) * w / h) ** 2 / 0.006 + (y - 0.74) ** 2 / 0.01 < 1
    img = np.where(pot[..., None], col("#c86a3a")[None, None, :], img)
    leaf = ((x - 0.75) * w / h) ** 2 / 0.01 + (y - 0.62) ** 2 / 0.008 < 1
    img = np.where(leaf[..., None], col("#3f7d32")[None, None, :] * (0.7 + 0.5 * n)[..., None], img)
    shadow = np.clip((x - 0.2) * 0.6 - (y - 0.2) * 0.3, 0, 0.25)
    img = img * (1 - shadow[..., None])
    return finish(img)


def finish(img):
    h, w = img.shape[:2]
    y = np.linspace(-1, 1, h)[:, None]
    x = np.linspace(-1, 1, w)[None, :]
    vig = 1 - 0.22 * (x**2 + y**2)
    img = img * vig[..., None]
    rng = np.random.default_rng(0)
    img = img + rng.normal(0, 4, img.shape)
    pil = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    return pil.filter(ImageFilter.GaussianBlur(0.7))


def main():
    os.makedirs(OUT, exist_ok=True)
    W, H = 1280, 960
    shots = {
        "topic": lambda: lake(W, H),
        "p0": lambda: lake(W, H, shift=0.05, horizon=0.6),
        "p1": lambda: lake(W, H, shift=-0.03, horizon=0.52),
        "p2": lambda: meadow(W, H),
        "p3": lambda: lake(W, H, shift=0.12, horizon=0.58),
        "p4": lambda: lake(W, H, seed=4, shift=0.3, horizon=0.62, hut=None),
        "p5": lambda: street(W, H),
        "p6": lambda: lake(W, H, shift=-0.06, horizon=0.55),
        "p7": lambda: lake(W, H, seed=2, shift=0.2, horizon=0.5, hut=None, time="day"),
    }
    for name, make in shots.items():
        make().save(os.path.join(OUT, f"{name}.jpg"), quality=82)
    # カメラの映像（縦長）。y4m にして Chromium の偽のカメラに流す
    lake(720, 1280, shift=0.18, horizon=0.55, hut=0.62).save(os.path.join(OUT, "camera.jpg"), quality=88)
    print("wrote", OUT, file=sys.stderr)


if __name__ == "__main__":
    main()
