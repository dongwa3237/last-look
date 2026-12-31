"""Builds media/sample.mp4 and media/sample.srt: an invented 18 s kettle film with planted faults."""
import base64, os, subprocess, wave, tempfile
import numpy as np
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
FPS, FRAMES, RATE = 24, 432, 48000
with tempfile.TemporaryDirectory() as tmp:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--allow-file-access-from-files"])
        page = b.new_page(); page.goto("file://" + os.path.join(HERE, "sample.html"))
        page.evaluate("Promise.all([document.fonts.load('700 190px \"Barlow Condensed\"'),document.fonts.load('400 58px Barlow')])")
        pipe = subprocess.Popen(["ffmpeg","-y","-loglevel","error","-f","image2pipe","-framerate",str(FPS),"-c:v","mjpeg","-i","-","-c:v","libx264","-qp","0","-preset","ultrafast",tmp+"/v.mkv"], stdin=subprocess.PIPE)
        for f in range(FRAMES):
            url = page.evaluate("draw(%d)" % f)
            if url.startswith("data:image/png"):
                import io
                from PIL import Image
                im = Image.open(io.BytesIO(base64.b64decode(url.split(",")[1]))).convert("RGB"); o = io.BytesIO(); im.save(o, "JPEG", quality=95); pipe.stdin.write(o.getvalue())
            else:
                pipe.stdin.write(base64.b64decode(url.split(",")[1]))
        pipe.stdin.close(); pipe.wait(); b.close()
    n = RATE * FRAMES // FPS; t = np.arange(n) / RATE; mix = np.zeros((n, 2))
    chords = [(196.0,246.94,293.66),(164.81,246.94,329.63),(130.81,261.63,329.63),(146.83,220.0,293.66)]
    step = 0.375
    for k in range(int(18 / step)):
        notes = chords[int(k * step // 4.5) % 4]; hz = notes[[0,1,2,1,2,1][k % 6]] * (2 if k % 6 in (2,4) else 1)
        s = int(k * step * RATE); d = np.arange(min(n - s, int(1.6 * RATE))) / RATE
        tone = (np.sin(2*np.pi*hz*d) + .35*np.sin(4*np.pi*hz*d) + .12*np.sin(6*np.pi*hz*d)) * np.exp(-3.2*d) * np.minimum(1, d/.006)
        pan = .5 + .25*np.sin(k); mix[s:s+len(d),0] += tone*(1-pan); mix[s:s+len(d),1] += tone*pan
    rng = np.random.default_rng(7); noise = np.convolve(rng.normal(size=n), np.ones(24)/24, "same")
    mix += (noise * (.05 + .12*((t>4)&(t<12))))[:,None]
    mix *= np.minimum(1, t/.3)[:,None] * np.minimum(1, (18-t)/1.2)[:,None]; mix *= .3/np.abs(mix).max()
    with wave.open(tmp+"/a.wav","wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((mix*32767).astype("<i2").tobytes())
    m = subprocess.run(["ffmpeg","-hide_banner","-i",tmp+"/a.wav","-af","ebur128","-f","null","-"],capture_output=True,text=True).stderr
    now = float([l for l in m.splitlines() if l.strip().startswith("I:")][-1].split()[1])
    subprocess.run(["ffmpeg","-y","-loglevel","error","-i",tmp+"/v.mkv","-i",tmp+"/a.wav","-af",f"volume={-21-now}dB","-c:v","libx264","-preset","slow","-crf","23","-pix_fmt","yuv420p",
        "-vf","scale=out_color_matrix=bt709:out_range=tv","-color_primaries","bt709","-color_trc","iec61966-2-1","-colorspace","bt709","-c:a","aac","-b:a","128k","-movflags","+faststart+write_colr","-shortest",ROOT+"/media/sample.mp4"],check=True)
open(ROOT+"/media/sample.srt","w").write("""1
00:00:01,000 --> 00:00:03,500
Some mornings ask for nothing.

2
00:00:07,875 --> 00:00:10,200
Just water, and a little time.

3
00:00:12,100 --> 00:00:13,000
Enough for you and for whoever wakes up next.

4
00:00:15,200 --> 00:00:17,500
Halden. Mornings, unhurried.
""")
