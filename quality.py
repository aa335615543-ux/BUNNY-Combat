"""CPU export helpers. All arrays are in RGB, no CUDA dependencies or model mutations."""
import numpy as np

HIGH = "高质量 High"
LOSSLESS = "无损 Lossless"
STANDARD = "兼容 Standard"
MODES = [HIGH, LOSSLESS, STANDARD]
CRF = {HIGH: 4, LOSSLESS: 0, STANDARD: 12}


def repair_grid(rgb, step=8):
    """Limit low-contrast grid steps without filtering fine detail or sharp edges.
    Each side is corrected symmetrically, preserving the local mean. RGB in 0..255.
    Only temporary export arrays may be passed here; inference tails stay unchanged.
    """
    out = np.array(rgb, dtype=np.float32, copy=True, order="C")
    for view in (out, out.transpose(1, 0, 2)):
        stop = view.shape[1] - 3
        if stop <= step:
            continue
        a, b, c, d, e, f = (view[:, step+k:stop+k:step] for k in range(-3, 3))
        jump = d - c
        left, right = c - b, e - d
        # Cross-edge difference in excess of the two local slopes.
        excess = jump - .5 * (left + right)
        strength = np.max(np.abs(jump), axis=-1, keepdims=True)
        # Estimate excess at this phase before changing any pixels. Pure noise,
        # unstructured texture and ramps should not acquire an inverse grid.
        side = .5 * (np.abs(left) + np.abs(right))
        weight = (strength <= 10.) & (side < 7)
        baseline = np.sum(side, axis=(0, 2), where=weight, dtype=np.float64)
        boundary = np.sum(np.abs(jump), axis=(0, 2), where=weight, dtype=np.float64)
        # A single faint edge crossing the grid is not a periodic artifact.
        support = np.maximum(boundary - 1.07 * baseline, 0.)
        if np.count_nonzero(support > support.max() * .08) < 3:
            continue
        energy = float(baseline.sum())
        excess_energy = float(boundary.sum()) - energy
        confidence = min(1., max(0., (excess_energy - energy*.07) / max(1., energy*.33)))
        if not confidence:
            continue
        activity = np.maximum(np.abs(left), np.abs(right))
        np.maximum(activity, np.abs(b-a), out=activity)
        np.maximum(activity, np.abs(f-e), out=activity)
        texture = np.max(activity, axis=-1, keepdims=True)
        # Gradually turn off across texture, strong luminance or chromatic edges.
        mask = np.clip((10.0 - texture) / 7., 0., 1.) * np.clip((15. - strength) / 8., 0., 1.)
        gain = np.clip((np.abs(jump)-.65*(np.abs(left)+np.abs(right)))*1.25, 0., 1.)
        amount = np.minimum(np.abs(excess)*.36, np.abs(jump)*.4)
        delta = np.sign(jump) * np.minimum(amount, 3.) * mask * gain * (jump * excess > 0.) * confidence
        c += delta
        d -= delta
        b += delta*.55
        e -= delta*.55
        a += delta*.2
        f -= delta*.2
    return np.clip(np.rint(out),0.,255.).astype(np.uint8)


def encoder_args(crf):
    """MP4 preview for the lossless profile uses the same quality as High."""
    if crf in (0, 4):
        return ["-c:v","libx264","-crf","4","-preset","medium","-pix_fmt","yuv420p","-bf","0",
                "-x264-params","aq-mode=3:aq-strength=1.0:dct-decimate=0:deblock=1,1"]
    return ["-c:v","libx264","-crf",str(crf),"-preset","veryfast","-pix_fmt","yuv420p","-bf","0"]
