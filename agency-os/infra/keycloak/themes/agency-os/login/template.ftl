<#--
  The frame of every Agency OS sign-in page (ADR 0059): the screening room (ADR 0057) with the
  sign-in card. It keeps everything Keycloak's base frame does (its scripts, the session checks,
  the messages, "try another way", identity providers) and changes only the markup around them.
  Text written by users or the realm is escaped by FreeMarker; only Keycloak's own sanitised
  messages are printed raw, as in the base theme.
-->
<#import "footer.ftl" as loginFooter>
<#import "theme-resources.ftl" as themeResourceTags>
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<!DOCTYPE html>
<html class="${properties.kcHtmlClass!}" lang="${lang}"<#if realm.internationalizationEnabled> dir="${(locale.rtl)?then('rtl','ltr')}"</#if>>

<head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#141210" />
    <title>${msg("aosPageTitle")}</title>
    <link rel="icon" href="${url.resourcesPath}/img/mark.svg" type="image/svg+xml" />
    <link rel="preload" href="${url.resourcesPath}/fonts/anuphan-thai-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
    <#if properties.styles?has_content>
        <#list properties.styles?split(' ') as style>
            <link href="${url.resourcesPath}/${style}" rel="stylesheet" />
        </#list>
    </#if>
    <script type="importmap">
        {
            "imports": {
                "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js"
            }
        }
    </script>
    <script src="${url.resourcesPath}/js/menu-button-links.js" type="module"></script>
    <#if scripts??>
        <#list scripts as script>
            <script src="${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <script type="module">
        <#outputformat "JavaScript">
        import { startSessionPolling } from ${(url.resourcesPath + "/js/authChecker.js")?c};

        startSessionPolling(
            ${url.ssoLoginInOtherTabsUrl?c}
        );
        </#outputformat>
    </script>
    <script type="module">
        document.addEventListener("click", (event) => {
            const link = event.target.closest("a[data-once-link]");

            if (!link) {
                return;
            }

            if (link.getAttribute("aria-disabled") === "true") {
                event.preventDefault();
                return;
            }

            const { disabledClass } = link.dataset;

            if (disabledClass) {
                link.classList.add(...disabledClass.trim().split(/\s+/));
            }

            link.setAttribute("role", "link");
            link.setAttribute("aria-disabled", "true");
        });
    </script>
    <#if authenticationSession??>
        <script type="module">
            <#outputformat "JavaScript">
            import { checkAuthSession } from ${(url.resourcesPath + "/js/authChecker.js")?c};

            checkAuthSession(
                ${authenticationSession.authSessionIdHash?c}
            );
            </#outputformat>
        </script>
    </#if>
</head>

<body class="${properties.kcBodyClass!}" data-page-id="login-${pageId}">
<div class="aos-room" aria-hidden="true">
    <div class="aos-beam"></div>
    <div class="aos-grain"></div>
</div>

<div class="${properties.kcLoginClass!}">
    <section class="aos-story" aria-hidden="true">
        <p class="aos-mark"><img src="${url.resourcesPath}/img/mark.svg" alt="" width="28" height="28" /> Agency OS</p>
        <div class="aos-wall">
            <figure class="aos-frame aos-frame-1"><span class="aos-frame-picture"></span><figcaption>${msg("aosFrameWaiting")}</figcaption></figure>
            <figure class="aos-frame aos-frame-2"><span class="aos-frame-picture"></span><figcaption>${msg("aosFrameApproved")}</figcaption></figure>
            <figure class="aos-frame aos-frame-3"><span class="aos-frame-picture"></span><figcaption>${msg("aosFramePosted")}</figcaption></figure>
        </div>
        <h2 class="aos-story-title">${msg("aosStoryTitle")}</h2>
        <p class="aos-story-text">${msg("aosStoryText")}</p>
    </section>

    <main class="aos-card-wrap">
        <div class="${properties.kcFormCardClass!}">
            <div class="aos-card-top">
                <p class="aos-mark aos-mark-small"><img src="${url.resourcesPath}/img/mark.svg" alt="" width="24" height="24" /> Agency OS</p>
                <#if realm.internationalizationEnabled && locale.supported?size gt 1>
                    <nav class="aos-locale" aria-label="${msg("languages")}">
                        <#list locale.supported?sort_by("languageTag")?reverse as l>
                            <a href="${l.url}" lang="${l.languageTag}"<#if l.languageTag == locale.currentLanguageTag> aria-current="true"</#if>>${msg("aosLocale_" + l.languageTag)}</a>
                        </#list>
                    </nav>
                </#if>
            </div>

            <header class="${properties.kcFormHeaderClass!}">
                <#if !(auth?has_content && auth.showUsername() && !auth.showResetCredentials())>
                    <h1 id="kc-page-title"><#nested "header"></h1>
                    <#if pageId == "login">
                        <p class="aos-lead">${msg("aosLoginLead")}</p>
                    </#if>
                <#else>
                    <#nested "show-username">
                    <h1 id="kc-page-title"><#nested "header"></h1>
                    <div id="kc-username" class="aos-who">
                        <span id="kc-attempted-username">${auth.attemptedUsername}</span>
                        <a id="reset-login" href="${url.loginRestartFlowUrl}">${msg("aosNotYou")}</a>
                    </div>
                </#if>
                <#if displayRequiredFields>
                    <p class="aos-help"><span class="required">*</span> ${msg("requiredFields")}</p>
                </#if>
            </header>

            <div id="kc-content">
                <div id="kc-content-wrapper">
                    <#-- App-initiated actions do not see warnings about the action they are completing. -->
                    <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
                        <div class="${properties.kcAlertClass!} aos-alert-${message.type}" role="<#if message.type = 'error'>alert<#else>status</#if>">
                            <span class="aos-icon aos-icon-${message.type}" aria-hidden="true"></span>
                            <span class="${properties.kcAlertTitleClass!}">${kcSanitize(message.summary)?no_esc}</span>
                        </div>
                    </#if>

                    <#nested "form">

                    <#if auth?has_content && auth.showTryAnotherWayLink()>
                        <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post">
                            <div class="aos-alt">
                                <input type="hidden" name="tryAnotherWay" value="on"/>
                                <button type="submit" class="aos-link">${msg("doTryAnotherWay")}</button>
                            </div>
                        </form>
                    </#if>

                    <#if switchOrganizationEnabled?? && switchOrganizationEnabled>
                        <form id="kc-switch-organization-form" action="${url.loginAction}" method="post">
                            <div class="aos-alt">
                                <input type="hidden" name="switchOrganization" value="true"/>
                                <button type="submit" class="aos-link">${msg("doSwitchOrganization")}</button>
                            </div>
                        </form>
                    </#if>

                    <#nested "socialProviders">

                    <#if displayInfo>
                        <div id="kc-info" class="${properties.kcSignUpClass!}">
                            <div id="kc-info-wrapper">
                                <#nested "info">
                            </div>
                        </div>
                    </#if>
                </div>
            </div>

            <@loginFooter.content/>
            <p class="aos-help aos-card-foot">${msg("aosHelp")}</p>
        </div>
    </main>
</div>
</body>
</html>
</#macro>
