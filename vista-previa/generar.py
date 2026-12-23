"""Genera public/vista-inicio.jpg y public/vista-sala.jpg (1200x630). Necesita Chrome y Pillow."""
import pathlib, subprocess, tempfile
from PIL import Image
AQUI = pathlib.Path(__file__).resolve().parent
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
for nombre, q in (("inicio", ""), ("sala", "?sala")):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        png = pathlib.Path(tmp) / "a.png"
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={tmp}/perfil",
                        "--window-size=1200,630", "--force-device-scale-factor=2", "--virtual-time-budget=8000",
                        f"--screenshot={png}", (AQUI / "plantilla.html").as_uri() + q], check=True, capture_output=True, timeout=60)
        img = Image.open(png).convert("RGB").resize((1200, 630), Image.LANCZOS)
    salida = AQUI.parent / "public" / f"vista-{nombre}.jpg"
    img.save(salida, quality=88, optimize=True, progressive=False)
    print(salida.name, img.size, salida.stat().st_size // 1024, "KB")
