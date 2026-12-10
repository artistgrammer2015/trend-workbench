#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static NSString *const productName = @"趋势判断工作台";
static NSString *const origin = @"http://127.0.0.1:43127";
// Ad and tracker blocking for the market-map view only. WebKit rules: one domain per rule (no regex alternation).
// finviz promotion bars and site chrome carry no stable selectors; hide them by their text, never the map itself.
static NSString *const finvizCleanScript =
    @"(() => {\n"
    @"  if (!/(^|\\.)finviz\\.com$/.test(location.hostname)) return;\n"
    @"  // Text that only appears in finviz's own promotion bars and top navigation.\n"
    @"  const markers = ['Get the Mobile App', 'mobile app for iOS', 'Claim Now', 'Cyber Sale', 'Get Elite', 'Upgrade to Elite',\n"
    @"    'Search ticker, company or profile', 'Stock Screener'];\n"
    @"  const isMap = el => [...el.querySelectorAll('canvas, svg, #map, [id*=\"map\"]')].some(n => {\n"
    @"    const r = n.getBoundingClientRect(); return r.width * r.height > 120000;\n"
    @"  });\n"
    @"  function bar(start) {\n"
    @"    let best = null;\n"
    @"    for (let el = start; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {\n"
    @"      const r = el.getBoundingClientRect();\n"
    @"      if (r.height > 170 || isMap(el)) break;\n"
    @"      if (r.width >= window.innerWidth * 0.85) best = el;\n"
    @"    }\n"
    @"    return best;\n"
    @"  }\n"
    @"  function clean() {\n"
    @"    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);\n"
    @"    const hits = new Set();\n"
    @"    for (let node = walker.nextNode(); node; node = walker.nextNode()) {\n"
    @"      const text = node.nodeType === 3 ? node.nodeValue : node.getAttribute && node.getAttribute('placeholder');\n"
    @"      if (text && markers.some(m => text.includes(m))) hits.add(node.nodeType === 3 ? node.parentElement : node);\n"
    @"    }\n"
    @"    for (const hit of hits) {\n"
    @"      const target = bar(hit);\n"
    @"      if (target && target.style.display !== 'none') target.style.setProperty('display', 'none', 'important');\n"
    @"    }\n"
    @"  }\n"
    @"  let queued = false;\n"
    @"  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; clean(); }); } };\n"
    @"  clean();\n"
    @"  new MutationObserver(schedule).observe(document.documentElement, {childList: true, subtree: true});\n"
    @"  window.addEventListener('resize', schedule);\n"
    @"})();\n"
    @"";
static NSString *const mapContentRules = @"[{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?doubleclick\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?googlesyndication\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?googletagservices\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?googleadservices\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?adservice\\\\.google\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?amazon-adsystem\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?adnxs\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?pubmatic\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?rubiconproject\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?openx\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?criteo\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?criteo\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?taboola\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?outbrain\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?33across\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?casalemedia\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?indexww\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?smartadserver\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?adsrvr\\\\.org[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?moatads\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?yieldmo\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?sharethrough\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?teads\\\\.tv[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?media\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?lijit\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?sovrn\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?gumgum\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?triplelift\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?3lift\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?adform\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?bidswitch\\\\.net[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?quantserve\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?scorecardresearch\\\\.com[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^https?://([^/]+\\\\.)?51\\\\.la[:/]\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\".*\",\"if-domain\":[\"*52etf.site\"]},\"action\":{\"type\":\"css-display-none\",\"selector\":\".promo-wrap, .site-entry, a[href*='kaihu']\"}},{\"trigger\":{\"url-filter\":\".*\",\"if-domain\":[\"*finviz.com\"]},\"action\":{\"type\":\"css-display-none\",\"selector\":\"ins.adsbygoogle, iframe[id^='google_ads'], div[id^='google_ads'], div[id^='div-gpt-ad'], div[id^='IC_D_'], div[id^='ad_'], .fv-ad, .ad-container, [data-ad-slot], [data-google-query-id]\"}}]";

@interface WorkbenchDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate>
@property(strong) NSWindow *window;
@property(strong) WKWebView *view;
@property(strong) NSMutableDictionary<NSString *, NSWindow *> *mapWindows;
@property(strong) NSMapTable<NSWindow *, WKWebView *> *mapViews;
@property(strong) WKContentRuleList *mapRules;
@property BOOL mapRulesCompiled;
@property(strong) NSMutableArray<void (^)(void)> *mapRuleWaiters;
@property(strong) NSTextField *starting;
@property(strong) NSTask *service;
@property(strong) NSMapTable<WKDownload *, NSURL *> *downloads;
@property BOOL ready;
@property BOOL closing;
@end

@implementation WorkbenchDelegate

- (void)showError:(NSString *)message {
    NSAlert *alert = [NSAlert new];
    alert.messageText = productName;
    alert.informativeText = message;
    [alert addButtonWithTitle:@"确定"];
    [alert runModal];
}

- (void)stopWithError:(NSString *)message {
    if (self.closing) return;
    self.closing = YES;
    [self showError:message];
    [NSApp terminate:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.downloads = [NSMapTable strongToStrongObjectsMapTable];
    NSMenu *menu = [NSMenu new];
    NSMenuItem *appItem = [NSMenuItem new];
    [menu addItem:appItem];
    NSMenu *appMenu = [NSMenu new];
    [appMenu addItemWithTitle:@"退出趋势判断工作台" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = appMenu;
    NSMenuItem *fileItem = [NSMenuItem new];
    [menu addItem:fileItem];
    NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"文件"];
    [fileMenu addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    fileItem.submenu = fileMenu;
    NSMenuItem *editItem = [NSMenuItem new];
    [menu addItem:editItem];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
    [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    editItem.submenu = editMenu;
    NSApp.mainMenu = menu;
    NSRect screen = NSScreen.mainScreen.visibleFrame;
    NSRect frame = NSMakeRect(0, 0, MIN(1440, NSWidth(screen) * 0.94), MIN(930, NSHeight(screen) * 0.90));
    self.window = [[NSWindow alloc] initWithContentRect:frame
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = productName;
    self.window.releasedWhenClosed = NO;
    self.window.delegate = self;
    self.mapWindows = [NSMutableDictionary dictionary];
    self.mapViews = [NSMapTable weakToStrongObjectsMapTable];
    self.mapRuleWaiters = [NSMutableArray array];
    self.window.minSize = NSMakeSize(420, 350);
    self.starting = [NSTextField labelWithString:@"正在打开工作台…"];
    self.starting.alignment = NSTextAlignmentCenter;
    self.window.contentView = self.starting;
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];

    NSURL *bundle = NSBundle.mainBundle.bundleURL;
    NSURL *resources = NSBundle.mainBundle.resourceURL;
    self.service = [NSTask new];
    self.service.executableURL = [bundle URLByAppendingPathComponent:@"Contents/Helpers/node"];
    self.service.arguments = @[[resources URLByAppendingPathComponent:@"server.mjs"].path, @"--port", @"43127", @"--announce-ready"];
    self.service.currentDirectoryURL = resources;
    NSPipe *pipe = [NSPipe pipe];
    self.service.standardOutput = pipe;
    self.service.standardError = NSFileHandle.fileHandleWithNullDevice;
    __weak WorkbenchDelegate *owner = self;
    self.service.terminationHandler = ^(NSTask *task) {
        dispatch_async(dispatch_get_main_queue(), ^{
            WorkbenchDelegate *controller = owner;
            [controller stopWithError:controller.ready ? @"本机行情服务已退出，请重新打开工作台。" :
                @"无法启动本机行情服务。请确认应用已完整解压，并检查本机端口 43127 是否被其他程序占用。"];
        });
    };
    NSError *error = nil;
    if (![self.service launchAndReturnError:&error]) {
        [self stopWithError:error.localizedDescription];
        return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @autoreleasepool {
            NSMutableData *pending = [NSMutableData data];
            while (pending.length < 8192) {
                NSData *chunk = pipe.fileHandleForReading.availableData;
                if (!chunk.length) return;
                [pending appendData:chunk];
                NSString *message = [[NSString alloc] initWithData:pending encoding:NSUTF8StringEncoding];
                if (![message containsString:@"TREND_WORKBENCH_READY 43127\n"]) continue;
                dispatch_async(dispatch_get_main_queue(), ^{ [self openWorkbench]; });
                return;
            }
        }
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (!self.ready) [self stopWithError:@"本机行情服务未能及时启动，请重新打开工作台。"];
    });
}

- (void)openWorkbench {
    if (self.ready || self.closing) return;
    self.ready = YES;
    WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
    configuration.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
    self.view = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:configuration];
    self.view.navigationDelegate = self;
    self.view.UIDelegate = self;
    self.window.contentView = self.view;
    [self.window makeFirstResponder:self.view];
    [self.view loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:[origin stringByAppendingString:@"/"]]]];
}

// Market maps (third-party heat maps) open over the whole window in their own web view.
// They share nothing with the local service and can be dismissed with the toolbar or Esc.
- (NSString *)mapNameFor:(NSURL *)url {
    NSDictionary<NSString *, NSString *> *maps = @{@"https://52etf.site/": @"A股云图", @"https://finviz.com/map?t=sec_all": @"美股云图",
                                                  @"https://altman.cloud-ip.cc/": @"智能选股"};
    return maps[url.absoluteString];
}

- (BOOL)isMapView:(WKWebView *)webView {
    for (NSWindow *window in self.mapWindows.allValues) if ([self.mapViews objectForKey:window] == webView) return YES;
    return NO;
}

// Each map gets its own window; clicking it again brings the existing window forward.
- (void)showMap:(NSURL *)url title:(NSString *)title {
    NSWindow *existing = self.mapWindows[url.absoluteString];
    if (existing) {
        [existing makeKeyAndOrderFront:nil];
        return;
    }
    CGFloat bar = 38;
    NSRect frame = self.window.frame;
    NSWindow *window = [[NSWindow alloc] initWithContentRect:[self.window contentRectForFrameRect:frame]
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    window.title = [NSString stringWithFormat:@"%@ · %@", title, productName];
    window.releasedWhenClosed = NO;
    window.delegate = self;
    window.minSize = NSMakeSize(480, 360);
    NSView *root = [[NSView alloc] initWithFrame:window.contentView.bounds];
    NSRect bounds = root.bounds;
    NSVisualEffectView *toolbar = [[NSVisualEffectView alloc] initWithFrame:NSMakeRect(0, NSHeight(bounds) - bar, NSWidth(bounds), bar)];
    toolbar.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
    toolbar.material = NSVisualEffectMaterialHeaderView;
    NSTextField *label = [NSTextField labelWithString:title];
    label.font = [NSFont boldSystemFontOfSize:13];
    label.frame = NSMakeRect(14, 10, 300, 18);
    [toolbar addSubview:label];
    NSButton *external = [NSButton buttonWithTitle:@"在浏览器打开" target:self action:@selector(openMapInBrowser:)];
    external.frame = NSMakeRect(NSWidth(bounds) - 130, 6, 120, 26);
    external.autoresizingMask = NSViewMinXMargin;
    external.bezelStyle = NSBezelStyleRounded;
    [toolbar addSubview:external];
    WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
    configuration.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
    [configuration.userContentController addUserScript:[[WKUserScript alloc] initWithSource:finvizCleanScript
        injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES]];
    WKWebView *view = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, NSWidth(bounds), NSHeight(bounds) - bar) configuration:configuration];
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    view.navigationDelegate = self;
    view.UIDelegate = self;
    view.allowsBackForwardNavigationGestures = YES;
    [root addSubview:view];
    [root addSubview:toolbar];
    window.contentView = root;
    self.mapWindows[url.absoluteString] = window;
    [self.mapViews setObject:view forKey:window];
    [window setFrameTopLeftPoint:[window cascadeTopLeftFromPoint:NSMakePoint(NSMinX(frame), NSMaxY(frame))]];
    [window makeKeyAndOrderFront:nil];
    [window makeFirstResponder:view];
    __weak WKWebView *weakView = view;
    [self withMapRules:^(WKContentRuleList *rules) {
        WKWebView *target = weakView;
        if (!target) return;
        if (rules) [target.configuration.userContentController addContentRuleList:rules];
        [target loadRequest:[NSURLRequest requestWithURL:url]];
    }];
}

// Compile the ad-blocking rules once; a failure loads maps unfiltered rather than not at all.
- (void)withMapRules:(void (^)(WKContentRuleList *))use {
    if (self.mapRulesCompiled) { use(self.mapRules); return; }
    __weak WorkbenchDelegate *owner = self;
    [self.mapRuleWaiters addObject:^{ use(owner.mapRules); }];
    if (self.mapRuleWaiters.count > 1) return;
    [WKContentRuleListStore.defaultStore compileContentRuleListForIdentifier:@"market-map-adblock-v1"
        encodedContentRuleList:mapContentRules completionHandler:^(WKContentRuleList *list, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            WorkbenchDelegate *controller = owner;
            controller.mapRules = list;
            controller.mapRulesCompiled = YES;
            NSArray *waiters = [controller.mapRuleWaiters copy];
            [controller.mapRuleWaiters removeAllObjects];
            for (void (^waiter)(void) in waiters) waiter();
        });
    }];
}

- (void)openMapInBrowser:(NSButton *)sender {
    WKWebView *view = [self.mapViews objectForKey:sender.window];
    NSURL *url = view.URL;
    if ([url.scheme isEqualToString:@"https"] || [url.scheme isEqualToString:@"http"]) [NSWorkspace.sharedWorkspace openURL:url];
}

- (void)windowWillClose:(NSNotification *)notification {
    NSWindow *closing = notification.object;
    if (closing == self.window) {
        // The workbench window owns the app; map windows close with it.
        [NSApp terminate:nil];
        return;
    }
    for (NSString *key in self.mapWindows.allKeys) {
        if (self.mapWindows[key] != closing) continue;
        WKWebView *view = [self.mapViews objectForKey:closing];
        [view stopLoading];
        view.navigationDelegate = nil;
        view.UIDelegate = nil;
        [self.mapViews removeObjectForKey:closing];
        [self.mapWindows removeObjectForKey:key];
    }
}

// HTTP Basic/Digest sign-in for pop-up windows (e.g. the stock picker). HTTPS only; never for the local workbench.
- (void)webView:(WKWebView *)webView didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge
    completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))completion {
    NSURLProtectionSpace *space = challenge.protectionSpace;
    BOOL password = [space.authenticationMethod isEqualToString:NSURLAuthenticationMethodHTTPBasic] ||
        [space.authenticationMethod isEqualToString:NSURLAuthenticationMethodHTTPDigest];
    if (![self isMapView:webView] || !password) {
        completion(NSURLSessionAuthChallengePerformDefaultHandling, nil);
        return;
    }
    if (!space.receivesCredentialSecurely || challenge.previousFailureCount >= 3) {
        completion(NSURLSessionAuthChallengeCancelAuthenticationChallenge, nil);
        return;
    }
    NSURLCredential *saved = [NSURLCredentialStorage.sharedCredentialStorage defaultCredentialForProtectionSpace:space];
    if (saved && challenge.previousFailureCount == 0) {
        completion(NSURLSessionAuthChallengeUseCredential, saved);
        return;
    }
    NSAlert *alert = [NSAlert new];
    alert.messageText = [NSString stringWithFormat:@"登录 %@", space.host];
    alert.informativeText = challenge.previousFailureCount ? @"用户名或密码不正确，请重新输入。" :
        [NSString stringWithFormat:@"该网站要求登录（%@）。", space.realm ?: @"受保护的页面"];
    NSView *form = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 260, 84)];
    NSTextField *user = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 58, 260, 24)];
    user.placeholderString = @"用户名";
    user.stringValue = saved.user ?: challenge.proposedCredential.user ?: @"";
    NSSecureTextField *secret = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0, 28, 260, 24)];
    secret.placeholderString = @"密码";
    NSButton *remember = [NSButton checkboxWithTitle:@"记住密码（保存在钥匙串）" target:nil action:nil];
    remember.frame = NSMakeRect(0, 0, 260, 20);
    remember.state = NSControlStateValueOn;
    [form addSubview:user];
    [form addSubview:secret];
    [form addSubview:remember];
    alert.accessoryView = form;
    [alert addButtonWithTitle:@"登录"];
    [alert addButtonWithTitle:@"取消"];
    alert.window.initialFirstResponder = user.stringValue.length ? secret : user;
    [alert beginSheetModalForWindow:webView.window completionHandler:^(NSModalResponse response) {
        if (response != NSAlertFirstButtonReturn) {
            completion(NSURLSessionAuthChallengeCancelAuthenticationChallenge, nil);
            return;
        }
        BOOL keep = remember.state == NSControlStateValueOn;
        NSURLCredential *entered = [NSURLCredential credentialWithUser:user.stringValue password:secret.stringValue
            persistence:keep ? NSURLCredentialPersistencePermanent : NSURLCredentialPersistenceForSession];
        NSURLCredentialStorage *storage = NSURLCredentialStorage.sharedCredentialStorage;
        if (keep) [storage setDefaultCredential:entered forProtectionSpace:space];
        else if (saved) [storage removeCredential:saved forProtectionSpace:space];
        completion(NSURLSessionAuthChallengeUseCredential, entered);
    }];
}

// Links that ask for a new window inside a map stay in that map's window.
- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if ([self isMapView:webView] && !action.targetFrame) [webView loadRequest:action.request];
    return nil;
}

// The 大V动态 panel links to posts and profiles: https://x.com/<handle> or https://x.com/<handle>/status/<digits>, nothing else.
- (BOOL)isXPostURL:(NSURL *)url {
    if (![url.scheme isEqualToString:@"https"] || ![url.host isEqualToString:@"x.com"] || url.port || url.user || url.password || url.query || url.fragment) return NO;
    NSRegularExpression *pattern = [NSRegularExpression regularExpressionWithPattern:@"^/[A-Za-z0-9_]{1,15}(/status/[0-9]{1,25})?$" options:0 error:nil];
    NSString *path = url.path ?: @"";
    return [pattern numberOfMatchesInString:path options:0 range:NSMakeRange(0, path.length)] == 1;
}

// 淘股吧 posts and blogs from 大V动态: https://www.tgb.cn/a/<code> or /blog/<digits>, nothing else.
- (BOOL)isTgbPostURL:(NSURL *)url {
    if (![url.scheme isEqualToString:@"https"] || ![url.host isEqualToString:@"www.tgb.cn"] || url.port || url.user || url.password || url.query) return NO;
    // Reply links (/a/<code>/<floorId>#<floorId>) may carry a numeric fragment; nothing else may.
    NSRegularExpression *pattern = [NSRegularExpression regularExpressionWithPattern:@"^/(a/[A-Za-z0-9]{4,24}(/[0-9]{1,15})?|blog/[0-9]{1,12})$" options:0 error:nil];
    NSRegularExpression *digits = [NSRegularExpression regularExpressionWithPattern:@"^[0-9]{1,15}$" options:0 error:nil];
    NSString *path = url.path ?: @"", *fragment = url.fragment;
    if (fragment && [digits numberOfMatchesInString:fragment options:0 range:NSMakeRange(0, fragment.length)] != 1) return NO;
    return [pattern numberOfMatchesInString:path options:0 range:NSMakeRange(0, path.length)] == 1;
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    NSURL *url = action.request.URL;
    if ([self isMapView:webView]) {
        BOOL web = [url.scheme isEqualToString:@"https"] || [url.scheme isEqualToString:@"http"] ||
            [url.scheme isEqualToString:@"about"] || [url.scheme isEqualToString:@"data"] || [url.scheme isEqualToString:@"blob"];
        decision(web && !action.shouldPerformDownload ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
        return;
    }
    BOOL local = [url.scheme isEqualToString:@"http"] && [url.host isEqualToString:@"127.0.0.1"]
        && [url.port isEqualToNumber:@43127] && !url.user && !url.password;
    if (action.shouldPerformDownload && (local || [url.absoluteString hasPrefix:[@"blob:" stringByAppendingFormat:@"%@/", origin]])) {
        decision(WKNavigationActionPolicyDownload);
    } else if (local && action.targetFrame) {
        decision(WKNavigationActionPolicyAllow);
    } else {
        decision(WKNavigationActionPolicyCancel);
        NSString *map = action.navigationType == WKNavigationTypeLinkActivated ? [self mapNameFor:url] : nil;
        if (map) {
            [self showMap:url title:map];
            return;
        }
        // Only these exact external pages may open, in the default browser.
        NSArray<NSString *> *external = @[@"https://x.com/bigbillge", @"https://t.me/craw2022", @"https://www.itiger.com/hans/news/breaking"];
        if (action.navigationType == WKNavigationTypeLinkActivated && ([external containsObject:url.absoluteString] || [self isXPostURL:url] || [self isTgbPostURL:url])) {
            [NSWorkspace.sharedWorkspace openURL:url];
        }
    }
}

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
 initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        completion(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}

- (void)webView:(WKWebView *)webView navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
    download.delegate = self;
}

// Download to a private file first. A failed or cancelled export must preserve the chosen destination.
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
    suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL *))completion {
    NSURL *directory = [[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES]
        URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtURL:directory withIntermediateDirectories:NO attributes:nil error:&error]) {
        completion(nil);
        [self showError:error.localizedDescription];
        return;
    }
    NSString *name = suggestedFilename.lastPathComponent;
    if ([name isEqualToString:@"."] || [name isEqualToString:@".."] || !name.length) name = @"TrendWorkbench-export";
    NSURL *file = [directory URLByAppendingPathComponent:name];
    [self.downloads setObject:file forKey:download];
    completion(file);
}

- (void)downloadDidFinish:(WKDownload *)download {
    NSURL *file = [self.downloads objectForKey:download];
    if (!file) return;
    [self.downloads removeObjectForKey:download];
    NSSavePanel *save = [NSSavePanel savePanel];
    save.nameFieldStringValue = file.lastPathComponent;
    [save beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSModalResponseOK) {
            NSError *error = nil;
            NSData *bytes = [NSData dataWithContentsOfURL:file options:NSDataReadingMappedIfSafe error:&error];
            if (!bytes || ![bytes writeToURL:save.URL options:NSDataWritingAtomic error:&error]) [self showError:error.localizedDescription];
        }
        [NSFileManager.defaultManager removeItemAtURL:file.URLByDeletingLastPathComponent error:nil];
    }];
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)data {
    NSURL *file = [self.downloads objectForKey:download];
    if (file) [NSFileManager.defaultManager removeItemAtURL:file.URLByDeletingLastPathComponent error:nil];
    [self.downloads removeObjectForKey:download];
    if (!self.closing && error.code != NSURLErrorCancelled) [self showError:error.localizedDescription];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }
- (void)applicationWillTerminate:(NSNotification *)notification {
    self.closing = YES;
    if (self.service.running) [self.service terminate];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        WorkbenchDelegate * __attribute__((objc_precise_lifetime)) delegate = [WorkbenchDelegate new];
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
