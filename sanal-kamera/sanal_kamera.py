# -*- coding: utf-8 -*-
"""
Sanal kamera: OBS Virtual Camera aygitina goruntu gonderir.
WhatsApp'ta kamera olarak "OBS Virtual Camera" secilecek.

Kurulum (bir kez):
    pip install pyvirtualcam opencv-python numpy

Kullanim:
    python sanal_kamera.py video.mp4        # videoyu dongu halinde oynatir
    python sanal_kamera.py foto.jpg         # sabit resim gosterir
    python sanal_kamera.py                  # test amacli renkli animasyon
"""

import sys
import time

import cv2
import numpy as np
import pyvirtualcam

WIDTH, HEIGHT, FPS = 1280, 720, 30


def video_frames(path):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        sys.exit(f"Video acilamadi: {path}")
    while True:
        ok, frame = cap.read()
        if not ok:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)  # basa sar
            continue
        yield cv2.resize(frame, (WIDTH, HEIGHT))


def image_frame(path):
    img = cv2.imread(path)
    if img is None:
        sys.exit(f"Resim acilamadi: {path}")
    return cv2.resize(img, (WIDTH, HEIGHT))


def demo_frame(t):
    """Hareketli test goruntusu: kayan renk + saat."""
    frame = np.zeros((HEIGHT, WIDTH, 3), np.uint8)
    frame[:, :, 0] = int(127 + 127 * np.sin(t))
    frame[:, :, 1] = int(127 + 127 * np.sin(t + 2))
    frame[:, :, 2] = int(127 + 127 * np.sin(t + 4))
    cv2.putText(frame, time.strftime("%H:%M:%S"), (40, 100),
                cv2.FONT_HERSHEY_SIMPLEX, 2, (255, 255, 255), 3)
    return frame


def main():
    kaynak = sys.argv[1] if len(sys.argv) > 1 else None
    frames = None
    sabit = None

    if kaynak and kaynak.lower().endswith((".jpg", ".jpeg", ".png", ".bmp")):
        sabit = image_frame(kaynak)
    elif kaynak:
        frames = video_frames(kaynak)

    with pyvirtualcam.Camera(width=WIDTH, height=HEIGHT, fps=FPS) as cam:
        print(f"Sanal kamera aktif: {cam.device}")
        print("WhatsApp arama ayarlarindan bu kamerayi sec. Cikis: Ctrl+C")
        while True:
            if sabit is not None:
                bgr = sabit
            elif frames is not None:
                bgr = next(frames)
            else:
                bgr = demo_frame(time.time())
            cam.send(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            cam.sleep_until_next_frame()


if __name__ == "__main__":
    main()
