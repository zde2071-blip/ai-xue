using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("AI 学")]
[assembly: AssemblyProduct("AI 学")]

namespace AiXue {
    static class Start {
        [STAThread]
        static void Main() {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            CoreWebView2Environment.SetLoaderDllFolderPath(AppDomain.CurrentDomain.BaseDirectory);
            using (var service=new LocalService())
            using (var form=new Desktop(service)) Application.Run(form);
        }
    }
    sealed partial class Desktop : Form {
        public static readonly string Root = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"AI Xue");
        static readonly string Preference = Path.Combine(Root,"config","keep-school");
        readonly LocalService service;
        readonly WebView2 view = new WebView2 { Dock=DockStyle.Fill, AllowExternalDrop=true };
        readonly Label loading = new Label { Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter,
                                             Text="正在打开考试日历…", BackColor=Color.White };
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=90*1024*1024, RecursionLimit=16 };
        readonly Timer watch = new Timer { Interval=2000 };
        SchoolWindow school;
        bool ready, closing, canClose, clearing;
        int schoolGeneration;
        int document;
        TaskCompletionSource<bool> guard;
        public Desktop(LocalService local) {
            service=local;
            Text="AI 学";
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition=FormStartPosition.CenterScreen;
            AutoScaleMode=AutoScaleMode.Dpi;
            Size=new Size(Math.Min(1320,Screen.PrimaryScreen.WorkingArea.Width),
                          Math.Min(870,Screen.PrimaryScreen.WorkingArea.Height));
            BackColor=Color.White;
            Controls.Add(view);
            Controls.Add(loading);
            loading.BringToFront();
            Shown += async (s,e) => { UpdateWindowLimits(); await Initialize(); };
            DpiChanged += (s,e) => BeginInvoke(new Action(UpdateWindowLimits));
            ResizeEnd += (s,e) => UpdateWindowLimits();
            FormClosing += CheckBeforeClosing;
            FormClosed += (s,e) => { watch.Dispose(); updateTimer.Dispose(); Release(); };
            watch.Tick += (s,e) => {
                if (!service.Alive) { watch.Stop(); Fail("本地服务已退出，请重新打开 AI 学。"); }
            };
        }
        void UpdateWindowLimits() {
            if (IsDisposed || WindowState==FormWindowState.Minimized) return;
            var area=Screen.FromControl(this).WorkingArea;
            var frame=SizeFromClientSize(new Size((1160*DeviceDpi+95)/96,(720*DeviceDpi+95)/96));
            MinimumSize=new Size(Math.Min(area.Width,frame.Width),Math.Min(area.Height,frame.Height));
            if (WindowState!=FormWindowState.Normal) return;
            int width=Math.Min(Width,area.Width), height=Math.Min(Height,area.Height);
            Bounds=new Rectangle(Math.Max(area.Left,Math.Min(Left,area.Right-width)),
                                 Math.Max(area.Top,Math.Min(Top,area.Bottom-height)),width,height);
        }
        bool Workspace(string address) {
            return service.Home!=null && Uri.TryCreate(address,UriKind.Absolute,out var url) &&
                   url.Scheme=="http" && url.IdnHost=="127.0.0.1" && url.UserInfo.Length==0 &&
                   url.Port==service.Home.Port && url.AbsolutePath=="/";
        }
        void External(string address) {
            if (!Uri.TryCreate(address,UriKind.Absolute,out var url) ||
                url.Scheme!=Uri.UriSchemeHttps || url.UserInfo.Length!=0) return;
            try { Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute=true }); }
            catch (System.ComponentModel.Win32Exception) { MessageBox.Show(this,"无法打开外部链接。","AI 学"); }
        }
        void Fail(string message) {
            if (IsDisposed || canClose) return;
            canClose=true;
            MessageBox.Show(this,message,"AI 学",MessageBoxButtons.OK,MessageBoxIcon.Information);
            Close();
        }
        async Task Initialize() {
            try {
                await service.Launch();
                if (IsDisposed) return;
                watch.Start();
                view.CreationProperties = new CoreWebView2CreationProperties { UserDataFolder=Path.Combine(Root,"Workspace") };
                await view.EnsureCoreWebView2Async(null);
                if (IsDisposed) return;
                var core = view.CoreWebView2;
                core.Settings.AreHostObjectsAllowed=false;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.IsWebMessageEnabled=true;
                core.Settings.IsGeneralAutofillEnabled=false;
                core.Settings.IsPasswordAutosaveEnabled=false;
                core.Settings.UserAgent+=" AiXueDesktop/2";
                core.PermissionRequested += (s,e) => {
                    if (e.PermissionKind!=CoreWebView2PermissionKind.ClipboardRead)
                        e.State=CoreWebView2PermissionState.Deny;
                };
                core.NavigationStarting += (s,e) => {
                    if (!Workspace(e.Uri)) {
                        if (e.Uri.StartsWith("blob:"+service.Home.AbsoluteUri,StringComparison.Ordinal)) return;
                        if (e.Uri.StartsWith(service.Home.AbsoluteUri+"api/",StringComparison.Ordinal) && e.IsUserInitiated) return;
                        e.Cancel=true;
                        if (e.IsUserInitiated) External(e.Uri);
                        return;
                    }
                    ready=false;
                    document++;
                    Release();
                };
                core.ContentLoading += (s,e) => { ready=!e.IsErrorPage && Workspace(core.Source); };
                core.NavigationCompleted += (s,e) => {
                    if (e.IsSuccess && Workspace(core.Source)) {
                        ready=true;
                        loading.Visible=false;
                        StartUpdates();
                    } else if (!e.IsSuccess && e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled) {
                        Fail("工作区载入失败，请重新打开 AI 学。");
                    }
                };
                core.ProcessFailed += (s,e) => {
                    if (e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited) {
                        Release();
                        if (service.Alive) core.Reload();
                    }
                };
                core.NewWindowRequested += (s,e) => {
                    e.Handled=true;
                    if (e.IsUserInitiated) External(e.Uri);
                };
                core.WebMessageReceived += Incoming;
                core.Navigate(service.Home.AbsoluteUri);
            } catch (WebView2RuntimeNotFoundException) {
                if (!IsDisposed && MessageBox.Show(this,"需要 Microsoft Edge WebView2 运行时。打开微软官方下载页？",
                    "AI 学",MessageBoxButtons.YesNo)==DialogResult.Yes)
                    External("https://developer.microsoft.com/microsoft-edge/webview2/");
                if (!IsDisposed) Close();
            } catch (ServiceBusyException) { Fail("资料目录已在另一个 AI 学窗口中打开。"); }
              catch (Exception) { Fail("启动失败，请检查应用是否完整，以及 WebView2 运行时是否已安装。"); }
        }

        async void CheckBeforeClosing(object sender,FormClosingEventArgs e) {
            if (canClose || !ready || !service.Alive || e.CloseReason==CloseReason.WindowsShutDown) return;
            e.Cancel=true;
            if (closing) return;
            closing=true;
            guard=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            try {
                await view.CoreWebView2.ExecuteScriptAsync(
                    "(async()=>{try{const ok=!window.StudyDesktop||await window.StudyDesktop.guard();" +
                    "chrome.webview.postMessage(ok?'leave-ok':'leave-stop')}catch{chrome.webview.postMessage('leave-stop')}})()");
                if (await Task.WhenAny(guard.Task,Task.Delay(15000))!=guard.Task) throw new TimeoutException();
                canClose=await guard.Task;
            } catch (Exception) {
                if (!IsDisposed) canClose=MessageBox.Show(this,"无法确认草稿是否已保存，仍然退出？","AI 学",
                    MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
            } finally { guard=null; closing=false; }
            if (restartRequested && !IsDisposed) {
                restartRequested=false;
                if (canClose) canClose=LaunchVerifiedInstaller();
                else PublishUpdate("ready");
            }
            if (canClose && !IsDisposed) BeginInvoke(new Action(Close));
        }

        void Release() {
            schoolGeneration++;
            school?.Release();
            school=null;
        }
        async Task ClearSchool() {
            Release();
            clearing=true;
            var cleaner = new SchoolWindow(true);
            try {
                await cleaner.ClearProfile();
                File.WriteAllText(Preference,"0");
            } finally {
                cleaner.Release();
                clearing=false;
            }
        }
        async void Incoming(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
            if (!ready || sender!=view.CoreWebView2 || !Workspace(e.Source) || !Workspace(view.CoreWebView2.Source)) return;
            Command job;
            try {
                string raw=e.TryGetWebMessageAsString();
                if (raw.StartsWith("update:",StringComparison.Ordinal)) {
                    UpdateCommand(raw.Substring(7));
                    return;
                }
                if (guard!=null && (raw=="leave-ok" || raw=="leave-stop")) {
                    guard.TrySetResult(raw=="leave-ok");
                    return;
                }
                job=Command.Parse(raw);
            } catch (Exception) { return; }
            if (job==null) return;
            int page=document;
            try {
                if (job.type=="release") { Release(); return; }
                if (job.type=="cancel" || job.type=="skip") {
                    if (school?.Job?.request==job.request) {
                        if (job.type=="skip") school.Skip(); else Release();
                    }
                    return;
                }
                if (clearing || school?.Job!=null) { Send(page,job,"failed"); return; }
                bool remember=!File.Exists(Preference) || File.ReadAllText(Preference).Trim()!="0";
                if (job.type=="preferences" || job.type=="retain") {
                    if(job.type=="retain") { File.WriteAllText(Preference,"1"); remember=true; }
                    Send(page,job,"preferences",remember);
                    return;
                }
                if (job.type=="forget" || (job.type=="connect" && !job.useSaved && !job.remember && remember)) {
                    int expected=schoolGeneration+1;
                    await ClearSchool();
                    remember=false;
                    if (IsDisposed || document!=page || schoolGeneration!=expected) return;
                    if (job.type=="forget") { Send(page,job,"forgot"); return; }
                }
                if (job.type=="connect") {
                    Release();
                    if (!job.useSaved) remember=job.remember;
                    File.WriteAllText(Preference,remember ? "1" : "0");
                }
                if (school==null) school=new SchoolWindow(remember);
                var child=school;
                child.Deliver=(current,type,data)=>{
                    if (school!=child || IsDisposed) return;
                    if (type=="opened" || type=="cancelled" || (type=="failed" && current.type!="fetch" && current.type!="etd" && current.type!="programme"))
                        BeginInvoke(new Action(()=>{ if (school==child && school.Job==null) Release(); }));
                    Send(page,current,type,data);
                };
                await child.Begin(this,job);
            } catch (Exception) { Release(); Send(page,job,"failed"); }
        }
        void Send(int page,Command job,string type,object value=null) {
            if (page!=document || !ready || IsDisposed || !Workspace(view.CoreWebView2.Source)) return;
            var result=new Dictionary<string,object> { ["type"]=type, ["request"]=job.request };
            if (type=="progress" && value is string[] phase) {
                result["step"]=phase[0];
                result["phase"]=phase[1];
                if (phase.Length>2 && phase[2]=="policy") result["reason"]="policy";
            }
            if (type=="failed" && value is string) result["reason"]=value;
            if (type=="preferences") result["remember"]=value;
            if (type=="result") result["snapshot"]=value;
            if (type=="asset") result["data"]=value;
            view.CoreWebView2.PostWebMessageAsJson(json.Serialize(result));
        }
    }
}
