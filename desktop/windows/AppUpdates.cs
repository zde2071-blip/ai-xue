using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Org.BouncyCastle.Math.EC.Rfc8032;

namespace AiXue {
    sealed partial class Desktop {
        sealed class Envelope {
            public string payload { get; set; }
            public string signature { get; set; }
        }
        sealed class Package {
            public string version { get; set; }
            public string summary { get; set; }
            public long size { get; set; }
            public string sha256 { get; set; }
        }
        readonly Timer updateTimer = new Timer { Interval=12*60*60*1000 };
        string phase="idle", installer;
        int percent;
        Package package;
        bool restartRequested;

        void PublishUpdate(string next, bool focus=false) {
            phase=next;
            if (IsDisposed || !ready || !Workspace(view.CoreWebView2.Source)) return;
            view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
                type="app-update", phase, focus, progress=percent,
                version=package?.version, summary=package?.summary
            }));
        }
        void StartUpdates() {
            if (updateTimer.Enabled) { PublishUpdate(phase); return; }
            updateTimer.Tick+=(s,e)=>UpdateCommand("auto");
            updateTimer.Start();
            UpdateCommand("auto");
        }
        static HttpWebResponse Open(string url) {
            var request=(HttpWebRequest)WebRequest.Create(url);
            request.UserAgent="AI-Xue/"+UpdateChannel.Current;
            request.Timeout=25000;
            request.ReadWriteTimeout=30000;
            var response=(HttpWebResponse)request.GetResponse();
            if (response.StatusCode==HttpStatusCode.OK && response.ResponseUri.Scheme=="https") return response;
            response.Dispose();
            throw new InvalidDataException();
        }
        static Package CheckRelease() {
            var parser=new JavaScriptSerializer { MaxJsonLength=16384, RecursionLimit=4 };
            using (var response=Open(UpdateChannel.Url+"/latest/download/windows-x64.json"))
            using (var reader=new BinaryReader(response.GetResponseStream())) {
                byte[] raw=reader.ReadBytes(16385);
                if (raw.Length>16384) throw new InvalidDataException();
                var envelope=parser.Deserialize<Envelope>(Encoding.UTF8.GetString(raw));
                byte[] data=Convert.FromBase64String(envelope.payload);
                byte[] signature=Convert.FromBase64String(envelope.signature);
                if (signature.Length!=64 || !Ed25519.Verify(signature,0,Convert.FromBase64String(UpdateChannel.Key),
                                                          0,data,0,data.Length)) throw new InvalidDataException();
                var result=parser.Deserialize<Package>(Encoding.UTF8.GetString(data));
                var version=new Version(result.version);
                if (version.ToString(3)!=result.version || result.size<=0 || result.size>2147483647 ||
                    result.sha256.Length!=64 || result.summary.Length>100) throw new InvalidDataException();
                return version>new Version(UpdateChannel.Current) ? result : null;
            }
        }
        static void Verify(Stream stream,Package item) {
            using (var hash=SHA256.Create()) {
                if (stream.Length!=item.size || !string.Equals(
                    BitConverter.ToString(hash.ComputeHash(stream)).Replace("-",""),item.sha256,
                    StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
            }
        }
        static string Download(Package item,IProgress<int> report) {
            string name="AI-Xue-"+item.version+"-Windows-x64.exe";
            string directory=Path.Combine(Root,"Updates");
            Directory.CreateDirectory(directory);
            string target=Path.Combine(directory,name);
            string partial=target+"."+Guid.NewGuid().ToString("N")+".part";
            try {
                using (var response=Open(UpdateChannel.Url+"/download/v"+item.version+"/"+name))
                using (var input=response.GetResponseStream())
                using (var output=new FileStream(partial,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None)) {
                    byte[] buffer=new byte[65536];
                    int count, last=0;
                    while ((count=input.Read(buffer,0,buffer.Length))>0) {
                        if (output.Position+count>item.size) throw new InvalidDataException();
                        output.Write(buffer,0,count);
                        int value=(int)(100*output.Position/item.size);
                        if (last!=value) { last=value; report.Report(value); }
                    }
                    output.Position=0;
                    Verify(output,item);
                }
                if (File.Exists(target)) File.Delete(target);
                File.Move(partial,target);
                return target;
            } finally { if (File.Exists(partial)) File.Delete(partial); }
        }
        async void UpdateCommand(string action) {
            if (closing || canClose || restartRequested) return;
            try {
                if (action=="check" || action=="auto") {
                    if (phase!="idle" && phase!="error" && phase!="current") {
                        if (action=="check") PublishUpdate(phase=="background"?"checking":phase,true);
                        return;
                    }
                    if (action=="check") PublishUpdate("checking");
                    else phase="background";
                    package=await Task.Run(CheckRelease);
                    if (IsDisposed) return;
                    PublishUpdate(package==null?"current":"available");
                } else if (action=="download" && phase=="available") {
                    percent=0;
                    PublishUpdate("downloading");
                    var report=new Progress<int>(value=>{
                        if (IsDisposed || phase!="downloading") return;
                        percent=value;
                        PublishUpdate(phase);
                    });
                    installer=await Task.Run(()=>Download(package,report));
                    PublishUpdate("ready");
                } else if (action=="install" && phase=="ready" && service.Alive) {
                    restartRequested=true;
                    PublishUpdate("installing");
                    Close();
                }
            } catch (Exception) { PublishUpdate(phase=="background"?"idle":"error"); }
        }
        bool LaunchVerifiedInstaller() {
            try {
                using (var file=new FileStream(installer,FileMode.Open,FileAccess.Read,FileShare.Read)) {
                    Verify(file,package);
                    using (var process=Process.Start(new ProcessStartInfo {
                        FileName=installer, WorkingDirectory=Path.GetDirectoryName(installer), UseShellExecute=false,
                        Arguments="/S /UPDATEPID="+Process.GetCurrentProcess().Id
                    })) return process!=null;
                }
            } catch (Exception) { PublishUpdate("error"); return false; }
        }
    }
}
