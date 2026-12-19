using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace AiXue {
    sealed class LocalService : IDisposable {
        readonly Process process = new Process();
        bool started, stopping;
        IntPtr job;
        public Uri Home { get; private set; }
        public bool Alive => started && !stopping && !process.HasExited;

        // A job closes any remaining CLI descendants if the desktop parent is force-quit.
        [StructLayout(LayoutKind.Sequential)]
        struct Limits {
            public long UserTime, JobTime;
            public uint Flags;
            public UIntPtr MinWorkingSet, MaxWorkingSet;
            public uint ActiveProcesses;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
            public ulong Reads, Writes, Other, BytesRead, BytesWritten, BytesOther;
            public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
        }
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
        static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll")]
        static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits info, int size);
        [DllImport("kernel32.dll")]
        static extern bool AssignProcessToJobObject(IntPtr job, IntPtr child);
        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);
        void Watch() {
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return;
            var limits = new Limits { Flags = 0x2000 };
            if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)) ||
                !AssignProcessToJobObject(job, process.Handle)) {
                CloseHandle(job);
                job = IntPtr.Zero;
            }
        }
        public async Task Launch() {
            var folder = AppDomain.CurrentDomain.BaseDirectory;
            var info = new ProcessStartInfo {
                FileName=Path.Combine(folder, "runtime", "python.exe"),
                Arguments=@"-I -B -u -X utf8 app\desktop\backend.py", WorkingDirectory=folder,
                UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true,
                RedirectStandardOutput=true, RedirectStandardError=true
            };
            foreach (string name in new[]{"AI_XUE_DATA_HOME","STUDY_CONFIG_DIR","STUDY_VAULT","PYTHONPATH","PYTHONHOME"})
                info.EnvironmentVariables.Remove(name);
            process.StartInfo = info;
            started = process.Start();
            Watch();
            process.BeginErrorReadLine();
            var read = process.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(read, Task.Delay(35000)) != read || stopping) throw new TimeoutException();
            string header = await read;
            if (header == "busy") throw new ServiceBusyException();
            if (!ushort.TryParse(header, out var port) || port < 1024) throw new InvalidDataException();
            var address = new Uri("http://127.0.0.1:" + port + "/");
            var request = (HttpWebRequest)WebRequest.Create(new Uri(address, "api/health"));
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            var health = request.GetResponseAsync();
            if (await Task.WhenAny(health, Task.Delay(8000)) != health || stopping) {
                request.Abort();
                throw new TimeoutException();
            }
            using (var response = (HttpWebResponse)await health)
            using (var stream = new StreamReader(response.GetResponseStream())) {
                var data = new JavaScriptSerializer().Deserialize<Health>(await stream.ReadToEndAsync());
                if (response.StatusCode != HttpStatusCode.OK || data == null || !data.ready || data.app != "ai-xue")
                    throw new InvalidDataException();
            }
            Home = address;
        }
        public void Dispose() {
            if (stopping) return;
            stopping = true;
            try {
                if (started && !process.HasExited) {
                    try { process.StandardInput.Close(); } catch (IOException) {}
                    if (!process.WaitForExit(4500) && !process.HasExited) process.Kill();
                }
            } catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
            finally {
                if (job != IntPtr.Zero) CloseHandle(job);
                process.Dispose();
            }
        }
        sealed class Health {
            public string app { get; set; }
            public bool ready { get; set; }
        }
    }
    sealed class ServiceBusyException : Exception {}
}
