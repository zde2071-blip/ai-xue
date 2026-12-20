using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AiXue {
    sealed class Command {
        public string type { get; set; }
        public string request { get; set; }
        public bool useSaved { get; set; }
        public bool remember { get; set; }
        public string[] courses { get; set; }
        public string url { get; set; }

        const string Module = @"\A[A-Z]{2,8}[0-9]{2,4}(?:TC|[A-Z])?\z";
        const string Asset = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/(?:resource|folder)/view\.php\?id=[1-9][0-9]{0,11}\z";
        const string Quiz = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/quiz/view\.php\?id=[1-9][0-9]{0,11}\z";
        const string Forum = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/forum/discuss\.php\?d=[1-9][0-9]{0,11}\z";
        const string Paper = @"\Ahttps://etd\.xjtlu\.edu\.cn/index\.html#/(?:SearchDetail/[\w-]+|(?:New)?PaperDetail/[\w-]+/[\w-]+/[\w-]+)\z";

        public static Command Parse(string raw) {
            if (string.IsNullOrEmpty(raw) || raw.Length > 4096) return null;
            var c = new JavaScriptSerializer { RecursionLimit=8 }.Deserialize<Command>(raw);
            if (c == null || !Guid.TryParseExact(c.request,"D",out var guid) || guid.ToString("D") != c.request ||
                c.courses == null || c.courses.Length > 60 ||
                c.courses.Any(k => k == null || !Regex.IsMatch(k,Module)) || c.url == null || c.url.Length >= 400 ||
                c.url.Any(ch => ch >= 128)) return null;
            switch (c.type) {
                case "fetch": return Regex.IsMatch(c.url,Asset) ? c : null;
                case "open": return Regex.IsMatch(c.url,Asset) || Regex.IsMatch(c.url,Forum) || Regex.IsMatch(c.url,Quiz) || Regex.IsMatch(c.url,Paper) ? c : null;
                case "retain": case "connect": case "etd": case "preferences": case "release": case "cancel": case "skip": case "forget":
                    return c.url.Length == 0 ? c : null;
                default: return null;
            }
        }
    }

    // Reuse the same InPrivate controller through the confirmation step so the originals
    // can be saved without another sign-in. A dialog close disposes the whole controller.
    sealed class SchoolWindow : Form {
        static readonly string[] Origins = {"https://ebridge.xjtlu.edu.cn","https://core.xjtlu.edu.cn","https://etd.xjtlu.edu.cn"};
        static readonly string[] Steps = {"ebridge","lm","etd"};
        readonly WebView2 view = new WebView2 { Dock=DockStyle.Fill, AllowExternalDrop=false };
        readonly Timer timer = new Timer { Interval=600 };
        readonly Label label = new Label { Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true };
        readonly Button skip = new Button { Dock=DockStyle.Right, Width=100, Text="跳过此站" };
        readonly Button cancel = new Button { Dock=DockStyle.Right, Width=84, Text="取消" };
        readonly Dictionary<string,object> snapshot = new Dictionary<string,object>();
        readonly HashSet<string> courses = new HashSet<string>();
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=24*1024*1024, RecursionLimit=16 };
        readonly string reader;
        readonly bool persistent;
        int index, generation, redirects;
        Form parent;
        DateTime redirected;
        DateTime deadline, absoluteDeadline;
        string phase;
        bool eligible, busy, stopped;
        string Step => Job.type == "fetch" ? "asset" : Steps[index];
        public Action<Command,string,object> Deliver;
        public Command Job { get; private set; }

        public SchoolWindow(bool remember) {
            persistent = remember;
            Text = "学校连接";
            StartPosition = FormStartPosition.CenterParent;
            AutoScaleMode = AutoScaleMode.Dpi;
            MinimumSize = new Size(650,480);
            Size = new Size(Math.Min(1030,Screen.PrimaryScreen.WorkingArea.Width),
                            Math.Min(760,Screen.PrimaryScreen.WorkingArea.Height));
            BackColor = Color.White;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var guide = new Panel { Dock=DockStyle.Top, Height=46, Padding=new Padding(14,7,12,7) };
            guide.Controls.Add(label);
            guide.Controls.Add(skip);
            guide.Controls.Add(cancel);
            Controls.Add(view);
            Controls.Add(guide);
            skip.Click += (s,e) => Skip();
            cancel.Click += (s,e) => UserClose();
            FormClosing += (s,e) => {
                if (!stopped && e.CloseReason == CloseReason.UserClosing) { e.Cancel=true; UserClose(); }
            };
            timer.Tick += async (s,e) => await Read();
            using (var stream = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("school-reader.js")))
                reader = stream.ReadToEnd();
        }

        static bool Allowed(Uri url) {
            return url.Scheme == Uri.UriSchemeHttps && url.IsDefaultPort && url.UserInfo.Length == 0 &&
                   (url.IdnHost.EndsWith(".xjtlu.edu.cn",StringComparison.OrdinalIgnoreCase) ||
                    url.IdnHost == "login.microsoftonline.com");
        }

        async Task Initialize() {
            if (view.CoreWebView2 != null) return;
            var folder = Path.Combine(Desktop.Root,persistent ? "SchoolProfile" : "SchoolPrivate");
            var env = await CoreWebView2Environment.CreateAsync(null,folder);
            if (stopped) return;
            var options = env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "School";
            options.IsInPrivateModeEnabled = !persistent;
            await view.EnsureCoreWebView2Async(env, options);
            if (stopped) return;
            var core = view.CoreWebView2;
            if (core.Profile.IsInPrivateModeEnabled == persistent) throw new InvalidOperationException();
            core.Settings.IsWebMessageEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsPasswordAutosaveEnabled=false;
            core.Settings.IsGeneralAutofillEnabled=false;
            core.DownloadStarting += (s,e) => e.Cancel=true;
            core.PermissionRequested += (s,e) => e.State=CoreWebView2PermissionState.Deny;
            core.NewWindowRequested += (s,e) => {
                e.Handled=true;
                if (Uri.TryCreate(e.Uri,UriKind.Absolute,out var url) && Allowed(url))
                    BeginInvoke(new Action(()=>{ if (!stopped && Job!=null) core.Navigate(url.AbsoluteUri); }));
            };
            core.NavigationStarting += (s,e) => {
                if (!Uri.TryCreate(e.Uri,UriKind.Absolute,out var url) || !Allowed(url)) {
                    e.Cancel=true;
                    if (e.Uri!="about:blank") Finish("failed","blocked");
                    return;
                }
                generation++;
                redirects++;
                redirected=DateTime.MaxValue;
                eligible=false;
                busy=false;
            };
            core.SourceChanged += (s,e) => {
                if (Uri.TryCreate(core.Source,UriKind.Absolute,out var url)) Text="学校连接   ·   "+url.IdnHost;
            };
            core.NavigationCompleted += (s,e) => {
                if (stopped || Job == null) return;
                if (!e.IsSuccess) {
                    if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) {
                        if (Job.type=="connect" && snapshot.Count>0) Advance();
                        else Finish("failed","network");
                    }
                    return;
                }
                eligible=Job.type!="open" && AtTarget();
                if (!eligible && Job.type!="open" && index>=0) redirected=DateTime.UtcNow;
            };
            core.WindowCloseRequested += (s,e) => UserClose();
            core.ProcessFailed += (s,e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Finish("failed");
            };
        }
        public async Task ClearProfile() {
            if (!persistent) throw new InvalidOperationException();
            CreateControl();
            var handle = view.Handle;
            await Initialize();
            await view.CoreWebView2.Profile.ClearBrowsingDataAsync();
        }
        void Present() {
            if (Visible || stopped) return;
            Show(parent);
            BringToFront();
            Activate();
        }
        public async Task Begin(Form owner, Command job) {
            Job = job;
            index = -1;
            snapshot.Clear();
            courses.Clear();
            label.Text = "正在打开学校窗口…";
            skip.Visible = job.type=="connect" || job.type=="etd";
            skip.Enabled = false;
            cancel.Text = job.type=="open" ? "完成" : "取消";
            WindowState=FormWindowState.Normal;
            parent=owner;
            CreateControl();
            var handle=view.Handle;
            if (job.type=="open") Present();
            Deliver?.Invoke(Job,"progress",new[]{"window","loading"});
            try {
                await Initialize();
                if (stopped || job!=Job) return;
                if (job.type=="open") {
                    label.Text = "学校原文 · 仅供个人学习";
                    view.CoreWebView2.Navigate(job.url);
                } else {
                    skip.Enabled = true;
                    timer.Start();
                    Advance();
                }
            } catch (Exception) { if (job==Job) Finish("failed"); }
        }
        public void Skip() { if ((Job?.type=="connect" || Job?.type=="etd") && skip.Enabled) Advance(); }
        void Advance() {
            if (stopped || Job==null) return;
            if (Job.type=="fetch") {
                if (index!=-1) { Finish("failed"); return; }
                index=1;
            } else if (Job.type=="etd" && index==-1) { index=2; }
            else { index++; }
            if (index==Steps.Length) { Finish("result", new Dictionary<string,object>(snapshot)); return; }
            generation++;
            eligible=false;
            busy=false;
            phase=null;
            absoluteDeadline=DateTime.UtcNow.AddSeconds(215);
            redirects=0;
            redirected=DateTime.MaxValue;
            label.Text = "请在学校页面完成验证。成功后将自动继续同步。";
            Progress("loading");
            view.CoreWebView2.Stop();
            view.CoreWebView2.Navigate(Origins[index]+(index==2 ? "/index.html#/Search" : "/"));
        }
        void Progress(string status) {
            if (phase==status || stopped || Job==null || index<0 || index>=Steps.Length) return;
            phase=status;
            if (phase=="assist") label.Text="请打开对应的考试时间表或真题检索页，读取会自动继续。";
            if (phase=="login" || phase=="assist") Present(); else if (Visible) Hide();
            deadline=DateTime.UtcNow.AddSeconds((phase=="login" || phase=="assist") ? 175 : phase=="reading" ? 85 : 25);
            if (deadline>absoluteDeadline) deadline=absoluteDeadline;
            Deliver?.Invoke(Job,"progress",new[]{Step,phase});
        }
        bool AtTarget() {
            return index>=0 && index<Origins.Length && Uri.TryCreate(view.CoreWebView2.Source,UriKind.Absolute,out var url)
                && Allowed(url) && url.GetLeftPart(UriPartial.Authority)==Origins[index];
        }
        void AddCodes(Dictionary<string,object> table) {
            if (!table.TryGetValue("headers",out var columns) || !(columns is object[] headers) ||
                !table.TryGetValue("rows",out var entries) || !(entries is object[] rows)) return;
            int code = Array.FindIndex(headers,s=>Regex.Replace(s as string ?? "",@"\s","").ToLowerInvariant()=="modulecode");
            if (code<0) return;
            foreach (object[] row in rows)
                if (code<row.Length && row[code] is string entry) courses.Add(entry.ToUpperInvariant().Replace(" ",""));
        }
        async Task Read() {
            if (stopped || Job == null || Job.type=="open") return;
            if (DateTime.UtcNow>deadline) {
                if ((Job.type=="connect" || Job.type=="etd") && (phase!="login" || snapshot.Count>0)) Advance();
                else Finish("failed","timeout");
                return;
            }
            if (!eligible && (DateTime.UtcNow-redirected).TotalSeconds>=1.5) Progress("login");
            if (!eligible || busy || !AtTarget()) return;
            int current = generation;
            busy=true;
            try {
                snapshot.TryGetValue("ebridge",out var ebridge);
                var input = new { ebridge, origin=Origins[index], request=Job.request, step=Step,
                                  courses=courses.OrderBy(c=>c).Union(Job.courses).ToArray(), url=Job.url, redirects=redirects };
                var reply = await view.CoreWebView2.ExecuteScriptAsync("("+reader+")("+json.Serialize(input)+")");
                if (stopped || Job==null || current!=generation || !eligible || !AtTarget()) return;
                var result=json.DeserializeObject(reply) as Dictionary<string,object>;
                if (result==null || !result.TryGetValue("state",out var state)) { Finish("failed","reader"); return; }
                if ((string)state=="wait") return;
                if ((string)state=="login" || (string)state=="assist") { Progress((string)state); return; }
                if ((string)state=="working") { Progress("reading"); return; }
                if ((string)state=="unavailable") { Advance(); return; }
                if ((string)state!="done" || !(result["data"] is Dictionary<string,object> data)) return;
                if (Step=="asset") { Finish("asset",data); return; }
                if (Step=="ebridge") AddCodes(data);
                if (Step=="lm" && data.TryGetValue("courses",out object list) && list is object[] modules) {
                    foreach (var module in modules.OfType<Dictionary<string,object>>()) {
                        if (!module.TryGetValue("shortname",out object name) || !(name is string title)) continue;
                        var match=Regex.Match(title.ToUpperInvariant(),@"^[A-Z]{2,8}\s*[0-9]{2,4}(?:TC|[A-Z])?(?![A-Z0-9])");
                        if (match.Success) courses.Add(Regex.Replace(match.Value,@"\s",""));
                    }
                }
                snapshot[Step]=data;
                Advance();
            } catch (Exception) { if (!stopped && current==generation) Finish("failed","reader"); }
            finally { if (current==generation) busy=false; }
        }
        void UserClose() { Finish(Job?.type=="open" ? "opened" : "cancelled"); }
        void Finish(string type,object data=null) {
            if (stopped || Job==null) return;
            timer.Stop();
            generation++;
            var job = Job;
            Job = null;
            eligible=false;
            Hide();
            Deliver?.Invoke(job,type,data);
        }
        public void Release() {
            stopped=true;
            timer.Dispose();
            Job=null;
            Deliver=null;
            view.Dispose();
            Dispose();
        }
    }
}
