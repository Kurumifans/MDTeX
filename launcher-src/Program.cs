using System.Diagnostics;
using System.Windows.Forms;
namespace MDTeXLauncher;
internal static class Program {
    [STAThread]
    private static int Main(string[] args) {
        var root = Path.Combine(AppContext.BaseDirectory, "_mdtex_internal", "release-1.0.0");
        var desktop = Path.Combine(root, "apps", "desktop");
        var electron = Path.Combine(root, "node_modules", "electron", "dist", "electron.exe");
        try {
            var documents = new List<string>();
            foreach (var arg in args) {
                if (arg == "--legacy" || arg == "--native-tex") continue;
                if (arg.StartsWith("--")) throw new ArgumentException("不支持的启动选项 " + arg);
                var file = Path.GetFullPath(arg);
                switch (Path.GetExtension(file).ToLowerInvariant()) {
                    case ".tex": case ".md": case ".markdown":
                    case ".txt": case ".docx": case ".epub": case ".mobi": case ".azw3":
                    case ".azw": case ".prc": case ".fb2": case ".fbz": case ".fb2z": case ".cbz": case ".cbr": case ".cb7": case ".cbt": case ".djvu": case ".djv":
                    case ".zip" when file.EndsWith(".fb2.zip", StringComparison.OrdinalIgnoreCase):
                        documents.Add(file);
                        break;
                    default: throw new ArgumentException("无法识别文件格式 " + file);
                }
            }
            var html = Path.Combine(desktop, "dist", "workspace.html");
            if (!File.Exists(html)) throw new FileNotFoundException(html);
            var start = new ProcessStartInfo(electron) {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
            };
            foreach (var key in new[]{"ELECTRON_RUN_AS_NODE","VITE_DEV_SERVER_URL","NODE_OPTIONS"})
                start.Environment.Remove(key);
            start.ArgumentList.Add(desktop);
            foreach (var file in documents) start.ArgumentList.Add(file);
            using var child = Process.Start(start) ?? throw new InvalidOperationException("启动失败");
            return 0;
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, "MDTeX", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}

