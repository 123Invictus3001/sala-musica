// Luz de la Sala: un resplandor alrededor de todo el escritorio que sigue la música que suena en Windows.
//  - Ritmo: escucha la salida de audio del sistema (WASAPI loopback). Nunca el micrófono; nada se graba ni se envía.
//  - Portada: la que Windows muestra en sus controles multimedia (Chrome, Edge, Spotify...).
//  - Dibujo: cuatro ventanas transparentes por pantalla, pegadas a los bordes, que dejan pasar los clics.
// Se compila con el csc de .NET Framework (C# 5): ver compilar.bat
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using MediaMgr = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;
using MediaSession = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;

[assembly: AssemblyTitle("Luz de la Sala")]
[assembly: AssemblyProduct("Luz de la Sala")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace LuzSala
{
    // ------------------------------------------------------------------ Windows
    static class Win
    {
        [StructLayout(LayoutKind.Sequential)] public struct PT { public int X, Y; public PT(int x, int y) { X = x; Y = y; } }
        [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
        [StructLayout(LayoutKind.Sequential)] public struct BMI { public int Size, W, H; public short Planes, Bits; public int Comp, Img, Xp, Yp, Used, Imp, Pal; }
        [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref PT pos, ref PT size, IntPtr src, ref PT at, int key, ref BLEND b, int flags);
        [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
        [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(PT p, uint f);
        [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int RegisterWindowMessage(string s);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BMI b, uint u, out IntPtr bits, IntPtr s, uint o);
        [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
        [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
        [DllImport("dwmapi.dll")] public static extern int DwmFlush();
        [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
        [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s);
        public static readonly int MSG_VER = RegisterWindowMessage("LuzSala_mostrar");
    }

    // ------------------------------------------------------------------ preferencias
    class Prefs
    {
        public bool Encendida = true, Chispas = true, Movimiento = true, SinMusica = false, Apartarse = false;
        public int Grosor = 17, Brillo = 100, Golpes = 100, Tono = 26, Angulo = 73, Intensidad = 100, Claridad = 50, Pantalla = 0;
        public string Modo = "portada"; // portada | tono | paleta | arcoiris

        static string Ruta { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "SalaMusical", "luz.ini"); } }
        public static Prefs Leer()
        {
            var p = new Prefs();
            try
            {
                foreach (var l in File.ReadAllLines(Ruta))
                {
                    int i = l.IndexOf('='); if (i < 1) continue;
                    var f = typeof(Prefs).GetField(l.Substring(0, i)); var v = l.Substring(i + 1); int n;
                    if (f == null) continue;
                    if (f.FieldType == typeof(bool)) f.SetValue(p, v == "True");
                    else if (f.FieldType == typeof(int)) { if (int.TryParse(v, out n)) f.SetValue(p, n); }
                    else f.SetValue(p, v);
                }
            }
            catch { }
            p.Grosor = Lim(p.Grosor, 6, 50); p.Brillo = Lim(p.Brillo, 30, 160); p.Golpes = Lim(p.Golpes, 0, 180); p.Angulo = Lim(p.Angulo, 10, 120);
            p.Intensidad = Lim(p.Intensidad, 0, 100); p.Claridad = Lim(p.Claridad, 25, 75); p.Tono = ((p.Tono % 360) + 360) % 360;
            if (Array.IndexOf(new[] { "portada", "tono", "paleta", "arcoiris" }, p.Modo) < 0) p.Modo = "portada";
            return p;
        }
        public void Guardar()
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Ruta));
                File.WriteAllLines(Ruta, typeof(Prefs).GetFields(BindingFlags.Public | BindingFlags.Instance).Select(f => f.Name + "=" + f.GetValue(this)).ToArray());
            }
            catch { }
        }
        public static int Lim(int v, int a, int b) { return v < a ? a : v > b ? b : v; }
    }

    // ------------------------------------------------------------------ colores (igual que public/rueda.js y luz.js)
    static class Tinte
    {
        static readonly float[] R = { 0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360 };
        static readonly float[] M = { 0, 28, 40, 52, 60, 80, 120, 180, 218, 250, 280, 320, 360 };
        public static float Vuelta(float d) { d %= 360; return d < 0 ? d + 360 : d; }
        static float Pasar(float x, float[] a, float[] b)
        {
            x = Vuelta(x);
            for (int i = 1; i < a.Length; i++) if (x <= a[i]) return b[i - 1] + (x - a[i - 1]) / (a[i] - a[i - 1]) * (b[i] - b[i - 1]);
            return 0;
        }
        public static float AMatiz(float rueda) { return Pasar(rueda, R, M); }
        public static float ARueda(float matiz) { return Pasar(matiz, M, R); }
        public static float[] Hsl(float h, float s, float l) // 0-360, 0-1, 0-1 -> 0-255
        {
            var o = new float[3]; int[] k0 = { 0, 8, 4 };
            for (int i = 0; i < 3; i++) { float k = (k0[i] + h / 30f) % 12; o[i] = 255 * (l - s * Math.Min(l, 1 - l) * Math.Max(-1, Math.Min(Math.Min(k - 3, 9 - k), 1))); }
            return o;
        }
        public static void AHsl(float r, float g, float b, out float h, out float s, out float l)
        {
            r /= 255; g /= 255; b /= 255;
            float mx = Math.Max(r, Math.Max(g, b)), mn = Math.Min(r, Math.Min(g, b)), k = mx - mn; l = (mx + mn) / 2;
            if (k == 0) { h = s = 0; return; }
            h = 60 * (mx == r ? ((g - b) / k + 6) % 6 : mx == g ? (b - r) / k + 2 : (r - g) / k + 4);
            s = k / (1 - Math.Abs(2 * l - 1));
        }
        public static float[] DeRueda(Prefs p, float grado, int dl)
        { return Hsl(AMatiz(grado), p.Intensidad / 100f, Prefs.Lim(p.Claridad + dl, 12, 92) / 100f); }
        public static float[][] De(Prefs p, float[][] portada)
        {
            switch (p.Modo)
            {
                case "tono": return new[] { DeRueda(p, p.Tono, 0), DeRueda(p, p.Tono, -12), DeRueda(p, p.Tono, 0), DeRueda(p, p.Tono, 12) };
                case "paleta": return new[] { DeRueda(p, p.Tono, 0), DeRueda(p, p.Tono + p.Angulo, 0), DeRueda(p, p.Tono + 180, 0), DeRueda(p, p.Tono - p.Angulo, 0) };
                case "arcoiris": return new[] { DeRueda(p, p.Tono, 0), DeRueda(p, p.Tono + 105, 0), DeRueda(p, p.Tono + 205, 0), DeRueda(p, p.Tono + 285, 0) };
                default: return portada;
            }
        }
        public static readonly float[][] Base = { new float[] { 229, 37, 61 }, new float[] { 138, 26, 56 }, new float[] { 255, 120, 90 }, new float[] { 214, 51, 108 } };
        public static float[][] DePortada(Bitmap img)
        {
            var w = new double[18]; var x = new double[18]; var y = new double[18]; var sa = new double[18]; var li = new double[18]; int gris = 0, total = 0;
            using (var b = new Bitmap(48, 48))
            {
                using (var g = Graphics.FromImage(b)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.DrawImage(img, 0, 0, 48, 48); }
                for (int j = 0; j < 48; j++) for (int i = 0; i < 48; i++)
                {
                    var c = b.GetPixel(i, j); float h, s, l; AHsl(c.R, c.G, c.B, out h, out s, out l); total++;
                    if (s < 0.18 || l < 0.08 || l > 0.95) { gris++; continue; }
                    double q = s * (1 - Math.Abs(l - 0.5) * 1.2), a = h * Math.PI / 180; int k = (int)(h / 20) % 18;
                    w[k] += q; x[k] += Math.Cos(a) * q; y[k] += Math.Sin(a) * q; sa[k] += s * q; li[k] += l * q;
                }
            }
            if (gris > total * 0.97) return new[] { new float[] { 235, 235, 245 }, new float[] { 160, 165, 185 }, new float[] { 255, 255, 255 }, new float[] { 120, 125, 145 } };
            var orden = Enumerable.Range(0, 18).Where(k => w[k] > 0).OrderByDescending(k => w[k]).ToArray();
            var sel = orden.Where(k => w[k] > w[orden[0]] * 0.12).Take(4).Select(k => new[] {
                Vuelta((float)(Math.Atan2(y[k], x[k]) * 180 / Math.PI)), (float)Math.Min(1, Math.Max(0.6, sa[k] / w[k] * 1.2)), (float)Math.Min(0.66, Math.Max(0.5, li[k] / w[k])) }).ToList();
            for (int i = 0; sel.Count < 4; i++) { var c = sel[i]; sel.Add(new[] { Vuelta(c[0] + (i % 2 == 1 ? -16 : 16)), c[1], i % 2 == 1 ? Math.Min(0.72f, c[2] + 0.1f) : Math.Max(0.42f, c[2] - 0.1f) }); }
            return sel.Select(c => Hsl(c[0], c[1], c[2])).ToArray();
        }
    }

    // ------------------------------------------------------------------ audio del sistema (loopback)
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class EnumeradorCom { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devs);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
        [PreserveSig] int OpenPropertyStore(int a, out IntPtr s);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    }
    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int share, int flags, long dur, long per, IntPtr fmt, IntPtr ses);
        [PreserveSig] int GetBufferSize(out uint n);
        [PreserveSig] int GetStreamLatency(out long l);
        [PreserveSig] int GetCurrentPadding(out uint n);
        [PreserveSig] int IsFormatSupported(int share, IntPtr fmt, out IntPtr near);
        [PreserveSig] int GetMixFormat(out IntPtr fmt);
        [PreserveSig] int GetDevicePeriod(out long a, out long b);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr h);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }
    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out int flags, out long pos, out long qpc);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint n);
    }

    class Oido
    {
        public volatile float Golpe, Agudos; public volatile bool Suena;
        public string Error = "";
        float piso, pico, presencia;

        public void Empezar() { var t = new Thread(Bucle) { IsBackground = true, Name = "audio" }; t.Start(); }
        void Bucle()
        {
            for (;;)
            {
                try { Escuchar(); Error = ""; } catch (Exception e) { Error = e.Message; }
                Golpe = Agudos = 0; Suena = false; presencia = 0;
                Thread.Sleep(1500); // cambió la salida de audio o no hay ninguna: se intenta otra vez
            }
        }
        static void Ok(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
        static string IdActual(IMMDeviceEnumerator en) { IMMDevice d; string id; if (en.GetDefaultAudioEndpoint(0, 1, out d) < 0) return null; d.GetId(out id); Marshal.ReleaseComObject(d); return id; }

        unsafe void Escuchar()
        {
            var en = (IMMDeviceEnumerator)new EnumeradorCom(); IMMDevice dev; object o; IntPtr fmt = IntPtr.Zero; IAudioClient cli = null;
            Ok(en.GetDefaultAudioEndpoint(0, 1, out dev)); string id; dev.GetId(out id);
            try
            {
                var iid = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"); Ok(dev.Activate(ref iid, 23, IntPtr.Zero, out o)); cli = (IAudioClient)o;
                Ok(cli.GetMixFormat(out fmt));
                int canales = Marshal.ReadInt16(fmt, 2), hz = Marshal.ReadInt32(fmt, 4), bits = Marshal.ReadInt16(fmt, 14);
                if (bits != 32) throw new Exception("Formato de audio no previsto");
                Ok(cli.Initialize(0, 0x20000, 2000000, 0, fmt, IntPtr.Zero)); // LOOPBACK
                iid = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"); Ok(cli.GetService(ref iid, out o)); var cap = (IAudioCaptureClient)o;
                Ok(cli.Start());
                // Graves: dos pasos bajos en 140 Hz. Agudos: lo que queda por encima de ~3 kHz.
                float kb = 1 - (float)Math.Exp(-2 * Math.PI * 140 / hz), ka = 1 - (float)Math.Exp(-2 * Math.PI * 3000 / hz);
                float b1 = 0, b2 = 0, a1 = 0; double eb = 0, ea = 0, et = 0; int n = 0, bloque = hz / 90; int vacio = 0; var rev = Environment.TickCount;
                for (;;)
                {
                    Thread.Sleep(8);
                    uint paquete; Ok(cap.GetNextPacketSize(out paquete));
                    if (paquete == 0) { if (++vacio > 12) Medir(0, 0, 0); } else vacio = 0;
                    while (paquete > 0)
                    {
                        IntPtr data; uint cuadros; int flags; long p1, p2; Ok(cap.GetBuffer(out data, out cuadros, out flags, out p1, out p2));
                        float* f = (float*)data; bool mudo = (flags & 2) != 0;
                        for (uint i = 0; i < cuadros; i++, f += canales)
                        {
                            float v = mudo ? 0 : canales > 1 ? (f[0] + f[1]) * 0.5f : f[0];
                            b1 += (v - b1) * kb; b2 += (b1 - b2) * kb; a1 += (v - a1) * ka; float hi = v - a1;
                            eb += b2 * b2; ea += hi * hi; et += v * v;
                            if (++n >= bloque) { Medir((float)Math.Sqrt(eb / n), (float)Math.Sqrt(ea / n), (float)Math.Sqrt(et / n)); eb = ea = et = 0; n = 0; }
                        }
                        cap.ReleaseBuffer(cuadros); Ok(cap.GetNextPacketSize(out paquete));
                    }
                    if (Environment.TickCount - rev > 2000) { rev = Environment.TickCount; if (IdActual(en) != id) return; }
                }
            }
            finally { if (cli != null) { cli.Stop(); Marshal.ReleaseComObject(cli); } if (fmt != IntPtr.Zero) Marshal.FreeCoTaskMem(fmt); Marshal.ReleaseComObject(dev); Marshal.ReleaseComObject(en); }
        }
        void Medir(float bajo, float alto, float total)
        {
            // Un aviso corto de Windows no debe encender la luz: hace falta sonido sostenido (~medio segundo)
            presencia += ((total > 0.0008f ? 1 : 0) - presencia) * (total > 0.0008f ? 0.018f : 0.010f);
            Suena = Suena ? presencia > 0.15f : presencia > 0.55f;
            piso += (bajo - piso) * (bajo < piso ? 0.10f : 0.005f);
            pico = Math.Max(Math.Max(pico * 0.9985f, bajo), piso * 1.25f + 0.0004f);
            Golpe = bajo < 0.0004f ? 0 : Math.Max(0, Math.Min(1, (bajo - piso) / (pico - piso)));
            Agudos = Math.Min(1, total > 0 ? alto / total * 1.6f : 0);
        }
    }

    // ------------------------------------------------------------------ lo que Windows dice que suena
    class Medios
    {
        public float[][] Colores = Tinte.Base; public string Titulo = ""; public bool HayPortada;
        MediaMgr mgr; string clave = ""; int intentos;

        static Task<T> Esperar<T>(Windows.Foundation.IAsyncOperation<T> a)
        {
            var t = new TaskCompletionSource<T>();
            a.Completed = (op, st) => { try { if (st == Windows.Foundation.AsyncStatus.Completed) t.TrySetResult(op.GetResults()); else if (st == Windows.Foundation.AsyncStatus.Error) t.TrySetException(op.ErrorCode); else t.TrySetCanceled(); } catch (Exception e) { t.TrySetException(e); } };
            return t.Task;
        }
        static T Ya<T>(Windows.Foundation.IAsyncOperation<T> a) { var t = Esperar(a); if (!t.Wait(4000)) throw new TimeoutException(); return t.Result; }

        public void Empezar() { new Thread(() => { for (;;) { try { Mirar(); } catch { } Thread.Sleep(1200); } }) { IsBackground = true, Name = "medios" }.Start(); }
        void Mirar()
        {
            if (mgr == null) mgr = Ya(MediaMgr.RequestAsync());
            MediaSession s = null;
            foreach (var x in mgr.GetSessions()) if (x.GetPlaybackInfo().PlaybackStatus == Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing) { s = x; break; }
            if (s == null) return; // en pausa se conservan los colores de la última
            var p = Ya(s.TryGetMediaPropertiesAsync());
            var k = s.SourceAppUserModelId + "|" + p.Title + "|" + p.Artist;
            if (k != clave) { clave = k; intentos = 0; HayPortada = false; Titulo = string.IsNullOrEmpty(p.Artist) ? p.Title : p.Title + " · " + p.Artist.Replace(" - Topic", ""); }
            if (HayPortada && intentos > 2 || intentos > 6) return; // la portada suele llegar un poco después que el título
            intentos++;
            if (p.Thumbnail == null) { if (intentos > 4) Colores = Tinte.Base; return; }
            using (var st = Ya(p.Thumbnail.OpenReadAsync()))
            {
                var n = (uint)st.Size; if (n == 0 || n > 20000000) return;
                using (var r = new Windows.Storage.Streams.DataReader(st.GetInputStreamAt(0)))
                {
                    if (!Esperar(r.LoadAsync(n)).Wait(4000)) return;
                    var b = new byte[r.UnconsumedBufferLength]; r.ReadBytes(b);
                    using (var ms = new MemoryStream(b)) using (var img = new Bitmap(ms)) { Colores = Tinte.DePortada(img); HayPortada = true; }
                }
            }
        }
        static Task<uint> Esperar(Windows.Storage.Streams.DataReaderLoadOperation a)
        {
            var t = new TaskCompletionSource<uint>();
            a.Completed = (op, st) => { try { t.TrySetResult(op.GetResults()); } catch (Exception e) { t.TrySetException(e); } };
            return t.Task;
        }
    }

    // ------------------------------------------------------------------ ventanas de luz
    class Tira : Form
    {
        public int X0, Y0, W, H; public IntPtr Hwnd; IntPtr dc, bmp, viejo; public unsafe int* Px; public int[] Mapa;
        public Tira(int x, int y, int w, int h)
        {
            X0 = x; Y0 = y; W = w; H = h; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; Bounds = new Rectangle(x, y, w, h);
            Text = "Luz de la Sala (borde)";
        }
        protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000 | 0x8; return c; } } // capa, deja pasar clics, sin barra, sin foco, encima
        protected override bool ShowWithoutActivation { get { return true; } }
        public unsafe void Preparar()
        {
            Hwnd = Handle;
            var b = new Win.BMI { Size = 40, W = W, H = -H, Planes = 1, Bits = 32 }; IntPtr bits;
            dc = Win.CreateCompatibleDC(IntPtr.Zero); bmp = Win.CreateDIBSection(dc, ref b, 0, out bits, IntPtr.Zero, 0);
            if (bmp == IntPtr.Zero) throw new OutOfMemoryException();
            viejo = Win.SelectObject(dc, bmp); Px = (int*)bits;
        }
        public void Mostrar()
        {
            var pos = new Win.PT(X0, Y0); var tam = new Win.PT(W, H); var cero = new Win.PT(0, 0); var bl = new Win.BLEND { Alpha = 255, Format = 1 };
            Win.UpdateLayeredWindow(Hwnd, IntPtr.Zero, ref pos, ref tam, dc, ref cero, 0, ref bl, 2);
        }
        public unsafe void Soltar() { Px = null; if (dc != IntPtr.Zero) { Win.SelectObject(dc, viejo); Win.DeleteObject(bmp); Win.DeleteDC(dc); dc = IntPtr.Zero; } Close(); }
    }

    class Chispa { public int T; public float X, Y, Vx, Vy, Vida, Dura, Tam; public float[] C; }

    // Todas las tiras de una pantalla comparten una tabla [posición en el borde][distancia al borde]
    class Marco
    {
        const int N = 512; public readonly Tira[] Tiras; readonly int fondo; readonly int[] tabla; readonly float esc; readonly List<Chispa> chispas = new List<Chispa>(); readonly Random azar = new Random();
        static readonly byte[] tono = Enumerable.Range(0, 4096).Select(i => (byte)Math.Round(255 * (1 - Math.Exp(-i / 512.0 * 1.5)))).ToArray();
        static readonly float[] caida = Enumerable.Range(0, 2048).Select(i => (float)Math.Exp(-i / 256.0)).ToArray();

        public Marco(Rectangle r, float escala)
        {
            esc = escala; fondo = Math.Min((int)(150 * escala), Math.Min(r.Width, r.Height) / 3); int d = fondo;
            tabla = new int[N * (d + 1)];
            Tiras = new[] { new Tira(r.X, r.Y, r.Width, d), new Tira(r.X, r.Bottom - d, r.Width, d), new Tira(r.X, r.Y + d, d, r.Height - 2 * d), new Tira(r.Right - d, r.Y + d, d, r.Height - 2 * d) };
            float rad = 10 * escala, mx = r.Width / 2f, my = r.Height / 2f;
            foreach (var t in Tiras)
            {
                t.Mapa = new int[t.W * t.H];
                for (int y = 0; y < t.H; y++) for (int x = 0; x < t.W; x++)
                {
                    float qx = t.X0 - r.X + x + .5f - mx, qy = t.Y0 - r.Y + y + .5f - my, bx = Math.Abs(qx) - mx + rad, by = Math.Abs(qy) - my + rad;
                    double fuera = Math.Sqrt(Math.Max(bx, 0) * (double)Math.Max(bx, 0) + Math.Max(by, 0) * (double)Math.Max(by, 0));
                    int dist = (int)Math.Max(0, rad - fuera - Math.Min(Math.Max(bx, by), 0)); if (dist > d) dist = d;
                    int a = (int)((Math.Atan2(qy / my, qx / mx) / (2 * Math.PI) + .5) * N) & (N - 1);
                    t.Mapa[y * t.W + x] = a * (d + 1) + dist;
                }
            }
        }
        static float Ruido(double x, int s) { double i = Math.Floor(x), f = x - i; f = f * f * (3 - 2 * f); return (float)(Azar((int)i, s) * (1 - f) + Azar((int)i + 1, s) * f); }
        static float Azar(int i, int s) { unchecked { uint h = (uint)(i * 374761393 + s * 668265263); h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) & 0xffff) / 65535f; } }

        public unsafe void Dibujar(float[][] col, float cant, float golpe, float agudos, double flujo, float dt, Prefs p)
        {
            float grosor = p.Grosor * esc, alcance = grosor * (1 + golpe * .9f), br = p.Brillo / 100f * cant; int D = fondo + 1;
            var c = new float[3];
            for (int i = 0; i < N; i++)
            {
                double u = i / (double)N, v = u * Math.PI * 2, ox = Math.Cos(v), oy = Math.Sin(v);
                // ruido que da la vuelta sin costura
                float n = Ruido(ox * 2.1 + flujo * .55, 1) * .33f + Ruido(oy * 2.1 + 40 - flujo * .4, 2) * .33f + Ruido(ox * 4.3 + oy * 3.1 + 90 + flujo * .8, 3) * .34f;
                float w = alcance * (.35f + n * 1.25f), q = 256f / (w * 1.15f), nucleo = 2.2f * esc + w * .16f;
                double k = u + flujo * .06 + n * .22; k = (k - Math.Floor(k)) * 4; int a = (int)k & 3; float m = (float)(k - Math.Floor(k)); m = m * m * (3 - 2 * m);
                for (int j = 0; j < 3; j++) c[j] = (float)Math.Pow((col[a][j] * (1 - m) + col[(a + 1) & 3][j] * m) / 255f, 1.3);
                float h0 = (.55f + golpe * .55f) * br, n0 = (.75f + golpe * .5f) * br;
                for (int d = 0; d < D; d++)
                {
                    int e = (int)(d * q); float halo = e < 2048 ? caida[e] * h0 : 0; float z = d / nucleo; int e2 = (int)(z * z * 256); float cen = e2 < 2048 ? caida[e2] * n0 : 0;
                    if (d > fondo * .75f) halo *= (fondo - d) / (fondo * .25f); // termina en cero justo donde acaba la ventana
                    int R = tono[Math.Min(4095, (int)((c[0] * halo + (c[0] * .72f + .28f) * cen) * 512))], G = tono[Math.Min(4095, (int)((c[1] * halo + (c[1] * .72f + .28f) * cen) * 512))], B = tono[Math.Min(4095, (int)((c[2] * halo + (c[2] * .72f + .28f) * cen) * 512))];
                    tabla[i * D + d] = Math.Max(R, Math.Max(G, B)) << 24 | R << 16 | G << 8 | B;
                }
            }
            fixed (int* tb = tabla) foreach (var t in Tiras)
            {
                if (t.Px == null) continue;
                fixed (int* mp = t.Mapa) { int* s = mp, o = t.Px, fin = mp + t.Mapa.Length; while (s < fin) *o++ = tb[*s++]; }
            }
            Chispear(col, cant, agudos, dt, p);
            foreach (var t in Tiras) t.Mostrar();
        }
        unsafe void Chispear(float[][] col, float cant, float agudos, float dt, Prefs p)
        {
            if (p.Chispas && p.Movimiento && cant > .3f && chispas.Count < 90 && azar.NextDouble() < dt * (14 + agudos * 50))
            {
                int k = azar.Next(4); var t = Tiras[k]; bool hor = k < 2; float vel = (float)(6 + azar.NextDouble() * 20) * esc, lado = (float)(azar.NextDouble() - .5) * 14 * esc;
                chispas.Add(new Chispa { T = k, X = hor ? azar.Next(t.W) : k == 2 ? 2 : t.W - 3, Y = hor ? (k == 0 ? 2 : t.H - 3) : azar.Next(t.H), Vx = hor ? lado : k == 2 ? vel : -vel, Vy = hor ? (k == 0 ? vel : -vel) : lado, Dura = 1.2f + (float)azar.NextDouble() * 2.2f, Tam = (1.1f + (float)azar.NextDouble() * 1.2f) * esc, C = col[azar.Next(4)] });
            }
            for (int i = chispas.Count - 1; i >= 0; i--)
            {
                var s = chispas[i]; s.Vida += dt; s.X += s.Vx * dt; s.Y += s.Vy * dt; if (s.Vida >= s.Dura) { chispas.RemoveAt(i); continue; }
                var t = Tiras[s.T]; if (t.Px == null) continue; float f = (float)Math.Sin(s.Vida / s.Dura * Math.PI) * cant; int r = (int)Math.Ceiling(s.Tam * 2);
                for (int y = (int)s.Y - r; y <= s.Y + r; y++) for (int x = (int)s.X - r; x <= s.X + r; x++)
                {
                    if (x < 0 || y < 0 || x >= t.W || y >= t.H) continue;
                    float dx = x - s.X, dy = y - s.Y, a = (float)Math.Exp(-(dx * dx + dy * dy) / (s.Tam * s.Tam)) * f; if (a < .02f) continue;
                    int* o = t.Px + y * t.W + x; int v = *o;
                    int R = Math.Min(255, (v >> 16 & 255) + (int)(a * (s.C[0] * .5f + 127))), G = Math.Min(255, (v >> 8 & 255) + (int)(a * (s.C[1] * .5f + 127))), B = Math.Min(255, (v & 255) + (int)(a * (s.C[2] * .5f + 127)));
                    *o = Math.Max((int)((uint)v >> 24), Math.Max(R, Math.Max(G, B))) << 24 | R << 16 | G << 8 | B;
                }
            }
        }
        public unsafe void Limpiar() { chispas.Clear(); foreach (var t in Tiras) { if (t.Px == null) continue; for (int i = 0; i < t.Mapa.Length; i++) t.Px[i] = 0; t.Mostrar(); } }
    }

    class Luz
    {
        readonly Control ui; readonly Prefs p; public readonly Oido Oido = new Oido(); public readonly Medios Medios = new Medios();
        public volatile bool Vista; // con la ventana de ajustes abierta se ve aunque no suene nada
        public float[][] Actual; readonly object candado = new object(); List<Marco> marcos = new List<Marco>(); volatile bool salir;
        readonly AutoResetEvent despertar = new AutoResetEvent(false);
        public double MsCuadro; public int Cuadros;

        public Luz(Control ui, Prefs p) { this.ui = ui; this.p = p; Actual = Tinte.De(p, Tinte.Base).Select(c => (float[])c.Clone()).ToArray(); }
        public void Empezar() { Rehacer(); Oido.Empezar(); Medios.Empezar(); new Thread(Bucle) { IsBackground = true, Name = "luz", Priority = ThreadPriority.AboveNormal }.Start(); }
        public void Avisar() { despertar.Set(); }
        public void Rehacer()
        {
            lock (candado)
            {
                foreach (var m in marcos) foreach (var t in m.Tiras) t.Soltar();
                marcos = new List<Marco>(); var todas = Screen.AllScreens;
                for (int i = 0; i < todas.Length; i++)
                {
                    if (p.Pantalla > 0 && p.Pantalla <= todas.Length && p.Pantalla != i + 1) continue;
                    var b = todas[i].Bounds; uint dx = 96, dy; try { Win.GetDpiForMonitor(Win.MonitorFromPoint(new Win.PT(b.X + 5, b.Y + 5), 2), 0, out dx, out dy); } catch { }
                    var m = new Marco(b, dx / 96f); foreach (var t in m.Tiras) { t.Show(); t.Preparar(); } marcos.Add(m);
                }
            }
            Avisar();
        }
        public void Cerrar() { salir = true; Avisar(); lock (candado) { foreach (var m in marcos) foreach (var t in m.Tiras) t.Soltar(); marcos.Clear(); } }
        public unsafe void Foto(string ruta)
        {
            lock (candado)
            {
                if (marcos.Count == 0) return; var m = marcos[0]; int w = m.Tiras[0].W, h = m.Tiras[2].H + 2 * m.Tiras[0].H, x0 = m.Tiras[0].X0, y0 = m.Tiras[0].Y0;
                using (var b = new Bitmap(w, h)) using (var g = Graphics.FromImage(b))
                {
                    g.Clear(Color.FromArgb(20, 24, 34));
                    foreach (var t in m.Tiras) if (t.Px != null) using (var q = new Bitmap(t.W, t.H, t.W * 4, PixelFormat.Format32bppPArgb, (IntPtr)t.Px)) g.DrawImage(q, new Rectangle(t.X0 - x0, t.Y0 - y0, t.W, t.H));
                    b.Save(ruta);
                }
            }
        }
        void Bucle()
        {
            float cant = 0, golpe = 0, agudos = 0; double flujo = 0; var reloj = System.Diagnostics.Stopwatch.StartNew(); double antes = 0, arriba = 0; bool apagada = true, aparte = false, bateria = false; int impar = 0;
            while (!salir)
            {
                try
                {
                    double ahora = reloj.Elapsed.TotalSeconds; float dt = (float)Math.Min(.1, Math.Max(0, ahora - antes)); antes = ahora;
                    if (ahora - arriba > 2)
                    {
                        arriba = ahora; int st; aparte = p.Apartarse && Win.SHQueryUserNotificationState(out st) == 0 && (st == 2 || st == 3 || st == 4);
                        bateria = SystemInformation.PowerStatus.PowerLineStatus == PowerLineStatus.Offline;
                        if (!apagada) lock (candado) foreach (var m in marcos) foreach (var t in m.Tiras) Win.SetWindowPos(t.Hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x4013); // siempre encima, sin quitar el foco
                    }
                    bool ver = p.Encendida && !aparte && (Oido.Suena || p.SinMusica || Vista);
                    cant += ((ver ? 1 : 0) - cant) * (1 - (float)Math.Exp(-dt * (ver ? 2.5 : 1.8)));
                    if (!ver && cant < .004f)
                    {
                        if (!apagada) { lock (candado) foreach (var m in marcos) m.Limpiar(); apagada = true; cant = 0; }
                        despertar.WaitOne(150); continue; // sin música no dibuja nada
                    }
                    apagada = false;
                    float g = p.Movimiento ? Oido.Golpe : .25f, a = Oido.Agudos;
                    golpe += (g - golpe) * (1 - (float)Math.Exp(-dt * (g > golpe ? 38 : 9))); agudos += (a - agudos) * (1 - (float)Math.Exp(-dt * 12));
                    if (p.Movimiento) flujo += dt * (.35 + golpe * 1.7);
                    var meta = Tinte.De(p, Medios.Colores); float mez = 1 - (float)Math.Exp(-dt * (Vista ? 14 : 1.8));
                    for (int i = 0; i < 4; i++) for (int j = 0; j < 3; j++) Actual[i][j] += (meta[i][j] - Actual[i][j]) * mez;
                    double t0 = reloj.Elapsed.TotalMilliseconds;
                    lock (candado) foreach (var m in marcos) m.Dibujar(Actual, cant, Math.Min(1.6f, golpe * p.Golpes / 100f), agudos, flujo, dt, p);
                    MsCuadro += (reloj.Elapsed.TotalMilliseconds - t0 - MsCuadro) * .1; Cuadros++;
                    if (Win.DwmFlush() != 0) Thread.Sleep(16);
                    if (bateria && (++impar & 1) == 0) Win.DwmFlush(); // con batería, la mitad de cuadros
                }
                catch { Thread.Sleep(200); }
            }
        }
    }

    // ------------------------------------------------------------------ controles propios
    static class Est
    {
        public static readonly Color Fondo = Color.FromArgb(24, 10, 17), Panel = Color.FromArgb(40, 18, 28), Texto = Color.FromArgb(246, 236, 238), Suave = Color.FromArgb(176, 152, 162), Rojo = Color.FromArgb(229, 37, 61);
        public static Font F(float t, bool n) { return new Font(n ? "Segoe UI Semibold" : "Segoe UI", t); }
        public static Color C(float[] c) { return Color.FromArgb((int)c[0], (int)c[1], (int)c[2]); }
    }
    class Lienzo : Control
    {
        protected float E { get { return DeviceDpi2 / 96f; } }
        float DeviceDpi2 { get { using (var g = CreateGraphics()) return g.DpiX; } }
        public Lienzo() { SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true); BackColor = Est.Fondo; ForeColor = Est.Texto; TabStop = true; }
        protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
        protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }
        protected override bool IsInputKey(Keys k) { var c = k & Keys.KeyCode; return c == Keys.Left || c == Keys.Right || c == Keys.Up || c == Keys.Down || base.IsInputKey(k); }
    }
    class Deslizador : Lienzo
    {
        public int Min, Max, Valor; public string Nombre, Unidad = ""; public event Action<int> Cambia;
        public Deslizador(string n, int a, int b, string u) { Nombre = n; Min = a; Max = b; Unidad = u; AccessibleName = n; AccessibleRole = AccessibleRole.Slider; Cursor = Cursors.Hand; }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; float s = E, y = Height - 11 * s, x0 = 8 * s, x1 = Width - 8 * s, x = x0 + (x1 - x0) * (Valor - Min) / (float)(Max - Min);
            using (var f = Est.F(9.5f, true)) TextRenderer.DrawText(g, Nombre, f, new Point(0, 0), Est.Texto);
            using (var f = Est.F(9.5f, false)) TextRenderer.DrawText(g, Valor + Unidad, f, new Rectangle(0, 0, Width, (int)(20 * s)), Est.Suave, TextFormatFlags.Right);
            using (var p = new Pen(Color.FromArgb(70, 48, 58), 5 * s) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(p, x0, y, x1, y);
            using (var p = new Pen(Est.Rojo, 5 * s) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(p, x0, y, x, y);
            if (Focused) using (var b = new SolidBrush(Color.FromArgb(90, Est.Rojo))) g.FillEllipse(b, x - 11 * s, y - 11 * s, 22 * s, 22 * s);
            using (var b = new SolidBrush(Est.Texto)) g.FillEllipse(b, x - 7 * s, y - 7 * s, 14 * s, 14 * s);
        }
        void Poner(int v) { v = Prefs.Lim(v, Min, Max); if (v == Valor) return; Valor = v; Invalidate(); if (Cambia != null) Cambia(v); }
        void Raton(int x) { float s = E; Poner((int)Math.Round(Min + (x - 8 * s) / (Width - 16 * s) * (Max - Min))); }
        protected override void OnMouseDown(MouseEventArgs e) { Focus(); if (e.Button == MouseButtons.Left) Raton(e.X); }
        protected override void OnMouseMove(MouseEventArgs e) { if (e.Button == MouseButtons.Left) Raton(e.X); }
        protected override void OnKeyDown(KeyEventArgs e) { if (e.KeyCode == Keys.Left || e.KeyCode == Keys.Down) Poner(Valor - 1); if (e.KeyCode == Keys.Right || e.KeyCode == Keys.Up) Poner(Valor + 1); }
    }
    class Interruptor : Lienzo
    {
        public bool Valor; public event Action<bool> Cambia;
        public Interruptor(string n) { Text = n; AccessibleName = n; AccessibleRole = AccessibleRole.CheckButton; Cursor = Cursors.Hand; }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; float s = E, h = 20 * s, w = 36 * s, y = (Height - h) / 2;
            using (var b = new SolidBrush(Valor ? Est.Rojo : Color.FromArgb(78, 58, 68))) { g.FillEllipse(b, 1, y, h, h); g.FillEllipse(b, 1 + w - h, y, h, h); g.FillRectangle(b, 1 + h / 2, y, w - h, h); }
            using (var b = new SolidBrush(Est.Texto)) g.FillEllipse(b, (Valor ? 1 + w - h : 1) + 3 * s, y + 3 * s, h - 6 * s, h - 6 * s);
            using (var f = Est.F(9.5f, Focused)) TextRenderer.DrawText(g, Text, f, new Rectangle((int)(w + 10 * s), 0, Width - (int)(w + 10 * s), Height), Est.Texto, TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
        }
        void Girar() { Valor = !Valor; Invalidate(); if (Cambia != null) Cambia(Valor); }
        protected override void OnMouseDown(MouseEventArgs e) { Focus(); if (e.Button == MouseButtons.Left) Girar(); }
        protected override void OnKeyDown(KeyEventArgs e) { if (e.KeyCode == Keys.Space || e.KeyCode == Keys.Enter) Girar(); }
    }
    class Segmentos : Lienzo
    {
        readonly string[] ids, nombres; public string Valor; public event Action<string> Cambia;
        public Segmentos(string[] i, string[] n) { ids = i; nombres = n; AccessibleName = "De dónde sale el color"; Cursor = Cursors.Hand; }
        static GraphicsPath Pild(RectangleF r) { var p = new GraphicsPath(); p.AddArc(r.X, r.Y, r.Height, r.Height, 90, 180); p.AddArc(r.Right - r.Height, r.Y, r.Height, r.Height, 270, 180); p.CloseFigure(); return p; }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; float w = (Width - 8f) / ids.Length;
            using (var p = Pild(new RectangleF(0, 0, Width - 1, Height - 1))) using (var b = new SolidBrush(Est.Panel)) g.FillPath(b, p);
            for (int i = 0; i < ids.Length; i++)
            {
                var r = new RectangleF(4 + i * w, 4, w, Height - 9); bool on = ids[i] == Valor;
                if (on) using (var p = Pild(r)) using (var b = new SolidBrush(Est.Rojo)) g.FillPath(b, p);
                if (on && Focused) using (var p = Pild(r)) using (var l = new Pen(Color.White, 1.5f)) g.DrawPath(l, p);
                using (var f = Est.F(9.5f, true)) TextRenderer.DrawText(g, nombres[i], f, Rectangle.Round(r), on ? Color.White : Est.Suave, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            }
        }
        void Poner(int i) { i = Prefs.Lim(i, 0, ids.Length - 1); if (ids[i] == Valor) return; Valor = ids[i]; Invalidate(); if (Cambia != null) Cambia(Valor); }
        protected override void OnMouseDown(MouseEventArgs e) { Focus(); Poner((int)((e.X - 4) / ((Width - 8f) / ids.Length))); }
        protected override void OnKeyDown(KeyEventArgs e) { int i = Array.IndexOf(ids, Valor); if (e.KeyCode == Keys.Left) Poner(i - 1); if (e.KeyCode == Keys.Right) Poner(i + 1); }
    }
    class RuedaControl : Lienzo
    {
        readonly Prefs p; readonly Func<float[][]> colores; public event Action Cambia; string toma; Bitmap fondo; string claveFondo;
        public RuedaControl(Prefs p, Func<float[][]> c) { this.p = p; colores = c; AccessibleName = "Rueda de colores. Flechas para girar, Mayús y flechas para el ángulo"; Cursor = Cursors.Hand; }
        float R { get { return Math.Min(Width, Height) / 2f * .94f; } }
        PointF En(float g, float q) { double a = g * Math.PI / 180; return new PointF(Width / 2f + (float)Math.Sin(a) * R * q, Height / 2f - (float)Math.Cos(a) * R * q); }
        IEnumerable<KeyValuePair<string, float>> Puntos()
        {
            if (p.Modo == "paleta") { yield return new KeyValuePair<string, float>("opuesto", p.Tono + 180); yield return new KeyValuePair<string, float>("mas", p.Tono + p.Angulo); yield return new KeyValuePair<string, float>("menos", p.Tono - p.Angulo); }
            yield return new KeyValuePair<string, float>("base", p.Tono);
        }
        Bitmap Disco()
        {
            var k = Width + "," + Height + "," + p.Intensidad + "," + p.Claridad; if (k == claveFondo) return fondo;
            if (fondo != null) fondo.Dispose(); claveFondo = k; fondo = new Bitmap(Width, Height, PixelFormat.Format32bppPArgb); float r1 = R, r0 = R * .42f;
            var lut = Enumerable.Range(0, 1440).Select(i => Est.C(Tinte.Hsl(Tinte.AMatiz(i / 4f), p.Intensidad / 100f, p.Claridad / 100f))).ToArray();
            var d = fondo.LockBits(new Rectangle(0, 0, Width, Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb); var fila = new int[Width];
            for (int y = 0; y < Height; y++)
            {
                for (int x = 0; x < Width; x++)
                {
                    float dx = x + .5f - Width / 2f, dy = y + .5f - Height / 2f, r = (float)Math.Sqrt(dx * dx + dy * dy), a = Math.Max(0, Math.Min(1, Math.Min(r1 - r, r - r0) + .5f));
                    var c = lut[(int)(Tinte.Vuelta((float)(Math.Atan2(dx, -dy) * 180 / Math.PI)) * 4) % 1440];
                    fila[x] = (int)(255 * a) << 24 | (int)(c.R * a) << 16 | (int)(c.G * a) << 8 | (int)(c.B * a);
                }
                Marshal.Copy(fila, 0, d.Scan0 + y * d.Stride, Width);
            }
            fondo.UnlockBits(d); return fondo;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; float s = E, cx = Width / 2f, cy = Height / 2f; bool port = p.Modo == "portada";
            g.DrawImageUnscaled(Disco(), 0, 0);
            using (var l = new Pen(Color.FromArgb(110, 255, 255, 255), s)) { g.DrawEllipse(l, cx - R * .7f, cy - R * .7f, R * 1.4f, R * 1.4f); for (int a = 0; a < 360; a += 15) g.DrawLine(l, En(a, a % 45 == 0 ? .63f : .66f), En(a, .7f)); }
            if (port) using (var b = new SolidBrush(Color.FromArgb(175, Est.Fondo))) g.FillEllipse(b, cx - R - 1, cy - R - 1, 2 * R + 2, 2 * R + 2);
            var c = colores(); int n = p.Modo == "tono" ? 1 : 4; var rc = new RectangleF(cx - R * .36f, cy - R * .36f, R * .72f, R * .72f);
            for (int i = 0; i < n; i++) using (var b = new SolidBrush(Est.C(c[i]))) if (n == 1) g.FillEllipse(b, rc); else g.FillPie(b, rc.X, rc.Y, rc.Width, rc.Height, -135 + i * 90, 90.5f);
            if (port) return;
            foreach (var k in Puntos())
            {
                bool pr = k.Key == "base"; float t = (pr ? 9 : 6.5f) * s; var q = En(k.Value, .7f);
                using (var b = new SolidBrush(Color.FromArgb(150, 0, 0, 0))) g.FillEllipse(b, q.X - t - 3 * s, q.Y - t - 3 * s, 2 * t + 6 * s, 2 * t + 6 * s);
                using (var b = new SolidBrush(Color.White)) g.FillEllipse(b, q.X - t - 2 * s, q.Y - t - 2 * s, 2 * t + 4 * s, 2 * t + 4 * s);
                using (var b = new SolidBrush(Est.C(Tinte.DeRueda(p, k.Value, 0)))) g.FillEllipse(b, q.X - t, q.Y - t, 2 * t, 2 * t);
            }
        }
        float Grado(MouseEventArgs e) { return Tinte.Vuelta((float)(Math.Atan2(e.X - Width / 2f, -(e.Y - Height / 2f)) * 180 / Math.PI)); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            Focus(); if (e.Button != MouseButtons.Left) return; double d = Math.Sqrt(Math.Pow(e.X - Width / 2f, 2) + Math.Pow(e.Y - Height / 2f, 2)); if (d > R * 1.1 || d < R * .38) return;
            toma = "base"; double cerca = 18 * E; bool hay = false;
            if (p.Modo != "portada") foreach (var k in Puntos()) { var q = En(k.Value, .7f); double z = Math.Sqrt(Math.Pow(e.X - q.X, 2) + Math.Pow(e.Y - q.Y, 2)); if (z < cerca) { cerca = z; toma = k.Key; hay = true; } }
            if (!hay) Mover(Grado(e));
        }
        protected override void OnMouseMove(MouseEventArgs e) { if (toma != null) Mover(Grado(e)); }
        protected override void OnMouseUp(MouseEventArgs e) { toma = null; }
        void Mover(float g)
        {
            if (p.Modo == "portada") p.Modo = "tono";
            if (toma == "base") p.Tono = (int)Math.Round(g) % 360; else if (toma == "opuesto") p.Tono = (int)Math.Round(Tinte.Vuelta(g + 180)) % 360;
            else { float a = Tinte.Vuelta((toma == "mas" ? 1 : -1) * (g - p.Tono)); if (a > 180) return; p.Angulo = Prefs.Lim((int)Math.Round(a), 10, 120); }
            if (Cambia != null) Cambia();
        }
        protected override void OnKeyDown(KeyEventArgs e)
        {
            int d = e.KeyCode == Keys.Right || e.KeyCode == Keys.Up ? 3 : e.KeyCode == Keys.Left || e.KeyCode == Keys.Down ? -3 : 0; if (d == 0) return;
            if (p.Modo == "portada") p.Modo = "tono"; if (e.Shift) p.Angulo = Prefs.Lim(p.Angulo + d, 10, 120); else p.Tono = (p.Tono + d + 360) % 360;
            if (Cambia != null) Cambia();
        }
    }

    // ------------------------------------------------------------------ ventana de ajustes e icono junto al reloj
    class Ajustes : Form
    {
        readonly Prefs p; readonly Luz luz; readonly NotifyIcon icono = new NotifyIcon(); readonly System.Windows.Forms.Timer reloj = new System.Windows.Forms.Timer { Interval = 400 };
        RuedaControl rueda; Segmentos modo; TextBox hex; Label datos, estado; Deslizador inten, clar; Interruptor encendida; ComboBox pantallas; bool cerrar, escribiendo, listo; Icon ico; IntPtr hico;
        readonly ToolStripMenuItem mEnc = new ToolStripMenuItem("Luz encendida"); float s = 1; int guardarEn;

        public Ajustes(Prefs p, bool mostrar)
        {
            this.p = p; luz = new Luz(this, p); Text = "Luz de la Sala"; BackColor = Est.Fondo; ForeColor = Est.Texto; FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; KeyPreview = true;
            using (var g = CreateGraphics()) s = g.DpiX / 96f; AutoScaleMode = AutoScaleMode.None; ClientSize = new Size(Z(720), Z(560)); Font = Est.F(9.5f, false);
            Armar(); Icono();
            var menu = new ContextMenuStrip(); mEnc.Checked = p.Encendida; mEnc.Click += delegate { p.Encendida = !p.Encendida; encendida.Valor = p.Encendida; encendida.Invalidate(); Cambio(); };
            menu.Items.Add(mEnc); menu.Items.Add("Configuración…", null, delegate { Abrir(); }); menu.Items.Add(new ToolStripSeparator()); menu.Items.Add("Salir", null, delegate { cerrar = true; Close(); });
            icono.ContextMenuStrip = menu; icono.Text = "Luz de la Sala"; icono.Visible = true; icono.MouseClick += (o, e) => { if (e.Button == MouseButtons.Left) Abrir(); };
            reloj.Tick += delegate { Refrescar(); }; reloj.Start(); var h = Handle; int si = 1; Win.DwmSetWindowAttribute(h, 20, ref si, 4);
            SystemEvents.DisplaySettingsChanged += Pantallas; luz.Empezar(); listo = true; abrirAlInicio = mostrar;
        }
        readonly bool abrirAlInicio; bool permitido;
        protected override void SetVisibleCore(bool v) { if (!permitido && !abrirAlInicio) { base.SetVisibleCore(false); permitido = true; return; } permitido = true; base.SetVisibleCore(v); }
        int Z(int v) { return (int)Math.Round(v * s); }
        void Pantallas(object o, EventArgs e) { if (IsDisposed) return; BeginInvoke((Action)delegate { LlenarPantallas(); luz.Rehacer(); }); }
        T Pon<T>(T c, int x, int y, int w, int h) where T : Control { c.SetBounds(Z(x), Z(y), Z(w), Z(h)); Controls.Add(c); return c; }
        Label Txt(string t, int x, int y, int w, int h, float tam, bool n, Color c) { return Pon(new Label { Text = t, Font = Est.F(tam, n), ForeColor = c, BackColor = Est.Fondo }, x, y, w, h); }
        Interruptor Int(string t, int y, bool v, Action<bool> f) { var i = new Interruptor(t) { Valor = v }; i.Cambia += b => { f(b); Cambio(); }; return Pon(i, 380, y, 316, 26); }
        Deslizador Des(string t, int x, int y, int a, int b, string u, int v, Action<int> f) { var d = new Deslizador(t, a, b, u) { Valor = v }; d.Cambia += n => { f(n); Cambio(); }; return Pon(d, x, y, 316, 42); }

        void Armar()
        {
            modo = Pon(new Segmentos(new[] { "portada", "tono", "paleta", "arcoiris" }, new[] { "Portada", "Un tono", "Paleta", "Arcoíris" }) { Valor = p.Modo }, 24, 20, 316, 38); modo.Cambia += m => { p.Modo = m; Cambio(); };
            rueda = Pon(new RuedaControl(p, () => Tinte.De(p, luz.Medios.Colores)), 52, 72, 260, 260); rueda.Cambia += Cambio;
            datos = Txt("", 24, 346, 190, 24, 9.5f, false, Est.Suave); Txt("#", 220, 346, 16, 24, 9.5f, true, Est.Texto);
            hex = Pon(new TextBox { BackColor = Est.Panel, ForeColor = Est.Texto, BorderStyle = BorderStyle.FixedSingle, MaxLength = 7, Font = Est.F(10, true), AccessibleName = "Código del color" }, 238, 343, 102, 26); hex.TextChanged += delegate { Hex(); };
            inten = Des("Intensidad del color", 24, 384, 0, 100, " %", p.Intensidad, v => { p.Intensidad = v; Propio(); }); clar = Des("Claridad del color", 24, 432, 25, 75, " %", p.Claridad, v => { p.Claridad = v; Propio(); });
            encendida = Int("Encender la luz", 20, p.Encendida, v => p.Encendida = v); Int("Movimiento con la música", 50, p.Movimiento, v => p.Movimiento = v); Int("Chispas", 80, p.Chispas, v => p.Chispas = v);
            Int("Dejarla encendida aunque no suene nada", 110, p.SinMusica, v => p.SinMusica = v); Int("Apartarse con juegos y pantalla completa", 140, p.Apartarse, v => p.Apartarse = v); Int("Abrir al iniciar Windows", 170, AlInicio, v => AlInicio = v);
            Des("Grosor", 380, 212, 6, 50, "", p.Grosor, v => p.Grosor = v); Des("Brillo", 380, 260, 30, 160, " %", p.Brillo, v => p.Brillo = v); Des("Fuerza de los golpes", 380, 308, 0, 180, " %", p.Golpes, v => p.Golpes = v);
            Txt("Pantalla", 380, 366, 90, 24, 9.5f, true, Est.Texto); pantallas = Pon(new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat, BackColor = Est.Panel, ForeColor = Est.Texto, AccessibleName = "Pantalla" }, 480, 362, 216, 28); LlenarPantallas();
            pantallas.DrawMode = DrawMode.OwnerDrawFixed; pantallas.ItemHeight = Z(20);
            pantallas.DrawItem += (o, e) => { if (e.Index < 0) return; bool sel = (e.State & DrawItemState.Selected) != 0 && (e.State & DrawItemState.ComboBoxEdit) == 0; using (var b = new SolidBrush(sel ? Est.Rojo : Est.Panel)) e.Graphics.FillRectangle(b, e.Bounds); TextRenderer.DrawText(e.Graphics, pantallas.Items[e.Index].ToString(), pantallas.Font, e.Bounds, Est.Texto, TextFormatFlags.VerticalCenter | TextFormatFlags.Left); };
            pantallas.SelectedIndexChanged += delegate { if (!listo) return; p.Pantalla = pantallas.SelectedIndex; p.Guardar(); luz.Rehacer(); };
            estado = Txt("", 24, 494, 672, 22, 9.5f, true, Est.Texto); estado.AutoEllipsis = true;
            Txt("Escucha lo que suena en tu PC, nunca el micrófono. Nada se graba ni se envía. Al cerrar esta ventana sigue junto al reloj.", 24, 520, 672, 22, 8.5f, false, Est.Suave);
            Refrescar();
        }
        void LlenarPantallas()
        {
            bool l = listo; listo = false; pantallas.Items.Clear(); pantallas.Items.Add("Todas"); int i = 0;
            foreach (var x in Screen.AllScreens) pantallas.Items.Add("Pantalla " + (++i) + (x.Primary ? " (principal)" : "")); pantallas.SelectedIndex = p.Pantalla < pantallas.Items.Count ? p.Pantalla : 0; listo = l;
        }
        void Propio() { if (p.Modo == "portada") p.Modo = "tono"; }
        void Hex()
        {
            if (escribiendo) return; var t = hex.Text.Trim().TrimStart('#'); int n; if (t.Length != 6 || !int.TryParse(t, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out n)) return;
            float h, sa, l; Tinte.AHsl(n >> 16 & 255, n >> 8 & 255, n & 255, out h, out sa, out l); p.Tono = (int)Math.Round(Tinte.ARueda(h)) % 360; p.Intensidad = (int)Math.Round(sa * 100); p.Claridad = Prefs.Lim((int)Math.Round(l * 100), 25, 75);
            if (p.Modo != "paleta") p.Modo = "tono"; inten.Valor = p.Intensidad; clar.Valor = p.Claridad; inten.Invalidate(); clar.Invalidate(); Cambio();
        }
        void Cambio() { mEnc.Checked = p.Encendida; modo.Valor = p.Modo; modo.Invalidate(); guardarEn = Environment.TickCount + 600; porGuardar = true; Refrescar(); luz.Avisar(); }
        bool porGuardar;
        void Refrescar()
        {
            if (porGuardar && Environment.TickCount - guardarEn > 0) { porGuardar = false; p.Guardar(); }
            if (!Visible) return;
            var c = Tinte.De(p, luz.Medios.Colores); rueda.Invalidate();
            datos.Text = p.Modo == "portada" ? "Colores de la portada" : "Tono " + p.Tono + "°" + (p.Modo == "paleta" ? " · Ángulo " + p.Angulo + "°" : "");
            if (!hex.Focused) { escribiendo = true; hex.Text = Est.C(c[0]).ToArgb().ToString("X8").Substring(2); escribiendo = false; }
            estado.Text = luz.Oido.Error != "" ? "No encuentro una salida de audio. Reintentando…" : !luz.Oido.Suena ? "No suena nada. La luz se enciende sola con la música." : luz.Medios.Titulo == "" ? "Siguiendo el audio de tu PC" : "Siguiendo: " + luz.Medios.Titulo;
        }
        bool AlInicio
        {
            get { try { using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")) return k != null && k.GetValue("LuzSala") != null; } catch { return false; } }
            set { try { using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")) if (value) k.SetValue("LuzSala", "\"" + Application.ExecutablePath + "\" --oculto"); else k.DeleteValue("LuzSala", false); } catch { } }
        }
        void Icono()
        {
            using (var b = new Bitmap(32, 32)) using (var g = Graphics.FromImage(b))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias; using (var l = new Pen(Est.Rojo, 4)) g.DrawEllipse(l, 3, 3, 26, 26); using (var r = new SolidBrush(Color.FromArgb(255, 160, 90))) g.FillEllipse(r, 11, 11, 10, 10);
                hico = b.GetHicon(); ico = Icon.FromHandle(hico);
            }
            Icon = ico; icono.Icon = ico;
        }
        public void Abrir() { permitido = true; Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); Refrescar(); }
        protected override void OnVisibleChanged(EventArgs e) { luz.Vista = Visible; luz.Avisar(); base.OnVisibleChanged(e); }
        protected override void WndProc(ref Message m) { if (m.Msg == Win.MSG_VER) Abrir(); base.WndProc(ref m); }
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!cerrar && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
            p.Guardar(); SystemEvents.DisplaySettingsChanged -= Pantallas; reloj.Stop(); icono.Visible = false; icono.Dispose(); luz.Cerrar(); Win.DestroyIcon(hico); base.OnFormClosing(e);
        }

        // Para comprobarlo sin mirar la pantalla: escribe números y dibuja el marco y la ventana en una imagen
        public void Diagnostico(string carpeta)
        {
            var t = new System.Windows.Forms.Timer { Interval = 100 }; int n = 0; var txt = new List<string>(); int c0 = 0; var cpu0 = TimeSpan.Zero; var pr = System.Diagnostics.Process.GetCurrentProcess();
            t.Tick += delegate
            {
                n++; if (n == 20) { c0 = luz.Cuadros; pr.Refresh(); cpu0 = pr.TotalProcessorTime; }
                if (n > 20 && n <= 70) txt.Add(luz.Oido.Golpe.ToString("0.00", CultureInfo.InvariantCulture));
                if (n != 70) return; t.Stop(); pr.Refresh();
                File.WriteAllLines(Path.Combine(carpeta, "luz.txt"), new[] { "fps " + (luz.Cuadros - c0) / 5.0, "ms por cuadro " + luz.MsCuadro.ToString("0.0"), "cpu de un nucleo % " + ((pr.TotalProcessorTime - cpu0).TotalSeconds / 5 * 100).ToString("0.0"), "memoria MB " + pr.WorkingSet64 / 1048576, "suena " + luz.Oido.Suena + " error [" + luz.Oido.Error + "]", "medios [" + luz.Medios.Titulo + "] portada " + luz.Medios.HayPortada, string.Join(" ", txt.ToArray()) });
                using (var b = new Bitmap(Width, Height)) { DrawToBitmap(b, new Rectangle(0, 0, Width, Height)); b.Save(Path.Combine(carpeta, "ajustes.png")); }
                luz.Foto(Path.Combine(carpeta, "marco.png")); cerrar = true; Close();
            };
            t.Start();
        }
    }

    static class Programa
    {
        [STAThread]
        static void Main(string[] a)
        {
            try { if (!Win.SetProcessDpiAwarenessContext(new IntPtr(-2))) Win.SetProcessDPIAware(); } catch { Win.SetProcessDPIAware(); }
            bool nueva; using (var m = new Mutex(true, "LuzSala_unica", out nueva))
            {
                if (!nueva) { Win.PostMessage(new IntPtr(0xffff), Win.MSG_VER, IntPtr.Zero, IntPtr.Zero); return; }
                Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
                var f = new Ajustes(Prefs.Leer(), Array.IndexOf(a, "--oculto") < 0); int d = Array.IndexOf(a, "--diagnostico"); if (d >= 0 && d + 1 < a.Length) f.Diagnostico(a[d + 1]);
                Application.Run(f);
            }
        }
    }
}
