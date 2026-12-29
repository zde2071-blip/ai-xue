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
        public int offset { get; set; }
        public int[] only { get; set; }
        public string paperTitle { get; set; }
        public string programmeChoice { get; set; }
        public bool background { get; set; }
        public bool agreeEtd { get; set; }

        const string Module = @"\A[A-Z]{2,8}[0-9]{2,4}(?:TC|[A-Z])?\z";
        const string Asset = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/(?:resource|folder)/view\.php\?id=[1-9][0-9]{0,11}\z";
        const string Quiz = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/quiz/view\.php\?id=[1-9][0-9]{0,11}\z";
        const string Forum = @"\Ahttps://core\.xjtlu\.edu\.cn/mod/forum/discuss\.php\?d=[1-9][0-9]{0,11}\z";
        const string Paper = @"\Ahttps://etd\.xjtlu\.edu\.cn/index\.html#/(?:SearchDetail/[\w-]+|(?:New)?PaperDetail/[\w-]+/[\w-]+/[\w-]+)\z";

        public static Command Parse(string raw) {
            if (string.IsNullOrEmpty(raw) || raw.Length > 4096) return null;
            var c = new JavaScriptSerializer { RecursionLimit=8 }.Deserialize<Command>(raw);
            if (c == null || !Guid.TryParseExact(c.request,"D",out var guid) || guid.ToString("D") != c.request ||
                (c.only != null && (c.only.Length>500 || c.only.Any(i=>i<0 || i>=500))) ||
                c.courses == null || c.courses.Length > 60 || c.offset<0 || c.offset>5000 || (c.paperTitle??"").Length>400 || (c.programmeChoice??"").Length>180 ||
                c.courses.Any(k => k == null || !Regex.IsMatch(k,Module)) || c.url == null || c.url.Length >= 400 ||
                c.url.Any(ch => ch >= 128)) return null;
            switch (c.type) {
                case "fetch": return Regex.IsMatch(c.url,Asset) || Regex.IsMatch(c.url,Paper) ? c : null;
                case "open": return Regex.IsMatch(c.url,Asset) || Regex.IsMatch(c.url,Forum) || Regex.IsMatch(c.url,Quiz) || Regex.IsMatch(c.url,Paper) ? c : null;
                case "retain": case "connect": case "programme": case "etd": case "preferences": case "release": case "cancel": case "skip": case "forget":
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
        static readonly string[] AuthenticationHosts = {
            "sso.xjtlu.edu.cn","authcenter.xjtlu.edu.cn","uim.xjtlu.edu.cn","trust.xjtlu.edu.cn","portalapp.xjtlu.edu.cn",
            "sso-xjtlu-edu-cn-s.xjtlu.edu.cn","uim-xjtlu-edu-cn-s.xjtlu.edu.cn",
            "authcenter-xjtlu-edu-cn-s.xjtlu.edu.cn","portalapp-xjtlu-edu-cn-s.xjtlu.edu.cn",
            "login.microsoftonline.com","login.microsoft.com","login.live.com"
        };
        readonly WebView2 view = new WebView2 { Dock=DockStyle.Fill, AllowExternalDrop=false };
        readonly Timer timer = new Timer { Interval=600 };
        readonly Label label = new Label { Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true };
        readonly Button skip = new Button { Dock=DockStyle.Right, Width=100, Text="跳过此站" };
        readonly Button cancel = new Button { Dock=DockStyle.Right, Width=84, Text="取消" };
        readonly Dictionary<string,object> snapshot = new Dictionary<string,object>();
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=90*1024*1024, RecursionLimit=16 };
        readonly string reader;
        readonly bool persistent;
        static readonly string ApprovalFile = Path.Combine(Desktop.Root,"SchoolProfile","EXAMXJTLU.approval");
        string etdApproval;
        static bool IsDigest(string value) => value!=null && Regex.IsMatch(value,@"\A[a-f0-9]{64}\z");
        void LoadApproval() {
            if (!persistent) return;
            try {
                if (File.Exists(ApprovalFile)) {
                    var saved=File.ReadAllText(ApprovalFile);
                    if (IsDigest(saved)) etdApproval=saved;
                }
            } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
        void SaveApproval(string value) {
            if (!persistent || !IsDigest(value)) return;
            etdApproval=value;
            try { File.WriteAllText(ApprovalFile,value); }
            catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
        int index, generation, redirects;
        Form parent;
        DateTime redirected;
        DateTime deadline, absoluteDeadline;
        string phase, paperPopup, paperDownload, etdAccount;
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
                    AuthenticationHosts.Contains(url.IdnHost));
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
            // The school profile has its own WebView2 password manager. Let
            // the student choose whether to save a login on this device.
            core.Settings.IsPasswordAutosaveEnabled=persistent;
            core.Settings.IsGeneralAutofillEnabled=false;
            core.DownloadStarting += (s,e) => e.Cancel=true;
            core.PermissionRequested += (s,e) => e.State=CoreWebView2PermissionState.Deny;
            core.NewWindowRequested += (s,e) => {
                e.Handled=true;
                if (Uri.TryCreate(e.Uri,UriKind.Absolute,out var url) && Allowed(url))
                    BeginInvoke(new Action(()=>{
                        if (stopped || Job==null) return;
                        if (url.GetLeftPart(UriPartial.Authority)==Origins[2] && url.AbsolutePath=="/index.html"
                            && Regex.IsMatch(url.Fragment,@"^#/(Policy|SearchDetail|PaperDetail|NewPaperDetail)/")) {
                            if (core.Source==url.AbsoluteUri) { core.Reload(); return; }
                            paperPopup=url.AbsoluteUri;
                        }
                        core.Navigate(url.AbsoluteUri);
                    }));
            };
            core.NavigationStarting += (s,e) => {
                if (!Uri.TryCreate(e.Uri,UriKind.Absolute,out var url) || !Allowed(url)) {
                    e.Cancel=true;
                    if (e.Uri!="about:blank") Finish("failed","blocked");
                    return;
                }
                if (index==2 && url.GetLeftPart(UriPartial.Authority)!=Origins[2]) etdAccount=null;
                if (Job?.type=="fetch" && index==2 && core.Source==Job.url &&
                    url.GetLeftPart(UriPartial.Authority)==Origins[2] &&
                    url.AbsolutePath.StartsWith("/api/v1/File/",StringComparison.Ordinal)) {
                    paperDownload=url.AbsoluteUri;
                    e.Cancel=true;
                    return;
                }
                generation++;
                redirects++;
                redirected=DateTime.MaxValue;
                eligible=false;
                busy=false;
            };
            core.SourceChanged += (s,e) => {
                // ETD opens its policy page as a fresh document. A hash-only
                // navigation otherwise leaves the old landing page mounted.
                if (paperPopup!=null && core.Source==paperPopup) {
                    paperPopup=null;
                    if (!e.IsNewDocument && Job!=null && !stopped) core.Reload();
                }
                if (Uri.TryCreate(core.Source,UriKind.Absolute,out var url))
                    Text=Job?.type=="connect" ? "学校统一登录 · 一次登录自动同步" : "学校连接   ·   "+url.IdnHost;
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
                if (eligible && phase=="login") Progress("loading");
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
            if (File.Exists(ApprovalFile)) File.Delete(ApprovalFile);
            etdApproval=null;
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
            if (job.type=="etd") LoadApproval();
            index = -1;
            snapshot.Clear();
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
                index=Job.url.StartsWith(Origins[2]+"/",StringComparison.Ordinal) ? 2 : 1;
            } else if (Job.type=="etd" && index==-1) { index=2; }
            else { index++; }
            if (index==Steps.Length || (Job.type=="connect" && index==2) || (Job.type=="programme" && index==1)) { Finish("result", new Dictionary<string,object>(snapshot)); return; }
            generation++;
            eligible=false;
            busy=false;
            phase=null;
            absoluteDeadline=DateTime.UtcNow.AddSeconds(215);
            loginStarted=false;
            redirects=0;
            redirected=DateTime.MaxValue;
            label.Text = index == 0 ? "请完成学校统一登录，成功后将自动同步考试安排、课件与真题。"
                : index == 1 ? "正在沿用登录状态同步 Learning Mall，如需确认请完成验证。"
                : "正在查询 ETD 真题库，如需确认请完成验证。";
            Progress("loading");
            view.CoreWebView2.Stop();
            view.CoreWebView2.Navigate(Job.type=="fetch" && index==2 ? Job.url :
                Origins[index]+(index==2 ? "/index.html" : index==1 ? "/my/" : "/urd/sits.urd/run/siw_portal.url"));
        }
        bool loginStarted;
        void Progress(string status,string reason=null) {
            if (status=="assist") label.Text=index!=2 ? "请打开对应的考试时间表，读取会自动继续。"
                : reason=="policy" ? "请核对 ETD 真题使用协议。" : "请打开历年真题检索页，读取会自动继续。";
            if (phase==status || stopped || Job==null || index<0 || index>=Steps.Length) return;
            if (Job.background && (status=="login" || status=="assist")) { Finish("failed","session"); return; }
            phase=status;
            if (phase=="login" && !loginStarted) {
                loginStarted=true;
                absoluteDeadline=absoluteDeadline.AddSeconds(600);
            }
            if (phase=="login") label.Text="请完成学校登录，成功后会自动继续。";
            if (phase=="login" || phase=="assist") Present(); else if (Visible) Hide();
            deadline=DateTime.UtcNow.AddSeconds(phase=="login" ? 600 : phase=="assist" ? 175 : phase=="reading" ? 85 : 25);
            if (deadline>absoluteDeadline) deadline=absoluteDeadline;
            Deliver?.Invoke(Job,"progress",new[]{Step,phase,reason});
        }
        bool AtTarget() {
            return index>=0 && index<Origins.Length && Uri.TryCreate(view.CoreWebView2.Source,UriKind.Absolute,out var url)
                && Allowed(url) && url.GetLeftPart(UriPartial.Authority)==Origins[index];
        }

        async Task Read() {
            if (stopped || Job == null || Job.type=="open") return;
            if (DateTime.UtcNow>deadline) {
                if (Job.type=="etd") Finish("failed",phase=="login"?"session":"timeout");
                else if (Job.type=="connect" && (phase!="login" || snapshot.Count>0)) Advance();
                else Finish("failed","timeout");
                return;
            }
            if (busy) return;
            if (!eligible) {
                if (phase=="login" || redirected==DateTime.MaxValue ||
                    !Uri.TryCreate(view.CoreWebView2.Source,UriKind.Absolute,out var site) ||
                    !Allowed(site) || !AuthenticationHosts.Contains(site.IdnHost)) return;
                if ((DateTime.UtcNow-redirected).TotalSeconds>=8) { Progress("login"); return; }
                // Give a silent SSO redirect time to finish. Only a real
                // prompt needs to show the school window immediately.
                int probe=generation;
                busy=true;
                try {
                    var check=new { origin=site.GetLeftPart(UriPartial.Authority),authenticationProbe=true };
                    var state=await view.CoreWebView2.ExecuteScriptAsync("("+reader+")("+json.Serialize(check)+").state");
                    if (!stopped && Job!=null && probe==generation && !eligible && state=="\"login\"") Progress("login");
                } catch (Exception) { /* The fallback above handles unavailable pages. */ }
                finally { if (probe==generation) busy=false; }
                return;
            }
            if (!AtTarget()) return;
            int current = generation;
            busy=true;
            try {
                object modules=null;
                var roster=new string[0];
                if (snapshot.TryGetValue("ebridge",out var raw) && raw is Dictionary<string,object> table) {
                    table.TryGetValue("modules",out modules);
                    if (Step=="lm" && table.TryGetValue("enrollments",out var rows) && rows is System.Collections.IEnumerable values)
                        roster=values.OfType<Dictionary<string,object>>().Where(r=>r.ContainsKey("course"))
                            .Select(r=>r["course"] as string).Where(c=>!String.IsNullOrEmpty(c)).ToArray();
                }
                var ebridge=new { modules, roster };
                var input = new { ebridge, origin=Origins[index], request=Job.request, step=Step,
                                  programme=Job.type=="programme", programmeChoice=Job.programmeChoice,
                                  courses=Job.courses, url=Job.url, redirects=redirects,
                                  offset=Job.offset, paperTitle=Job.paperTitle, only=Job.only, paperDownload, etdAccount,
                                  agreeEtd=Job.type=="etd" && Job.agreeEtd,
                                  etdApproval=Job.type=="etd" && etdAccount!=null ? etdApproval : null,
                                  authenticationHosts=AuthenticationHosts };
                paperDownload=null;
                var reply = await view.CoreWebView2.ExecuteScriptAsync("("+reader+")("+json.Serialize(input)+")");
                if (stopped || Job==null || current!=generation || !eligible || !AtTarget()) return;
                var result=json.DeserializeObject(reply) as Dictionary<string,object>;
                if (result==null || !result.TryGetValue("state",out var state)) { Finish("failed","reader"); return; }
                if ((string)state=="wait") {
                    if (Job.type=="etd" && index==2 && new Uri(view.CoreWebView2.Source).Fragment=="#/index" &&
                        result.TryGetValue("etdAccount",out var id) && id is string hash && IsDigest(hash))
                        etdAccount=hash;
                    if (Job.type=="etd" && index==2 && etdAccount!=null &&
                        new Uri(view.CoreWebView2.Source).Fragment=="#/SearchDetail/EXAMXJTLU" &&
                        result.TryGetValue("etdApproval",out var approval)) SaveApproval(approval as string);
                    return;
                }
                if ((string)state=="login" || (string)state=="assist") {
                    result.TryGetValue("reason",out var detail);
                    if (Job.background && (string)state=="assist" && detail!=null) Finish("failed",detail);
                    else Progress((string)state,detail as string);
                    return;
                }
                if ((string)state=="working") { Progress("reading"); return; }
                if ((string)state=="unavailable") {
                    if (Job.type=="fetch" || Job.type=="etd" || Job.type=="programme") Finish("failed",result.TryGetValue("reason",out object reason)?reason:"unavailable");
                    else Advance();
                    return;
                }
                if ((string)state!="done" || !(result["data"] is Dictionary<string,object> data)) return;
                if (Step=="asset") { Finish("asset",data); return; }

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
            paperPopup=null;
            paperDownload=null;
            etdAccount=null;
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
