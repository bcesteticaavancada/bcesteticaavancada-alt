const toggle=document.getElementById("menuToggle");
const drawer=document.getElementById("siteDrawer");
const overlay=document.getElementById("menuOverlay");
const closeButton=document.getElementById("drawerClose");
const isMobileBeta=document.documentElement.hasAttribute("data-bc-mobile-beta");

function ensureBCGestaoMenuLink(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.querySelector('[data-bc-gestao-link="true"]'))return;

  const contactLink=Array.from(nav.querySelectorAll("a")).find(function(link){
    return link.textContent.trim()==="Contato";
  });
  if(!contactLink)return;

  const link=document.createElement("a");
  link.textContent="BC Gestão";
  link.href=new URL("../gestao/login/",contactLink.href).href;
  link.setAttribute("data-bc-gestao-link","true");
  nav.insertBefore(link,contactLink);
}

function ensureBCInstallMenuLink(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.querySelector('[data-bc-install-link="true"]'))return;
  const contactLink=Array.from(nav.querySelectorAll("a")).find(function(link){
    return link.textContent.trim()==="Contato";
  });
  if(!contactLink)return;
  const link=document.createElement("a");
  link.textContent="Instalar app";
  link.href=new URL("../instalar/",contactLink.href).href;
  link.setAttribute("data-bc-install-link","true");
  nav.insertBefore(link,contactLink);
}

function ensureBCChatMenuLink(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.querySelector('[data-bc-chat-link="true"]'))return;
  const contactLink=Array.from(nav.querySelectorAll("a")).find(function(link){
    return link.textContent.trim()==="Contato";
  });
  if(!contactLink)return;
  const link=document.createElement("a");
  link.textContent="Falar com a BC";
  link.href=new URL("../conversa/",contactLink.href).href;
  link.setAttribute("data-bc-chat-link","true");
  nav.insertBefore(link,contactLink);
}
function ensureBCAreaClienteMenuLink(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.querySelector('[data-bc-area-link="true"]'))return;
  const contactLink=Array.from(nav.querySelectorAll("a")).find(function(link){
    return link.textContent.trim()==="Contato";
  });
  if(!contactLink)return;
  const link=document.createElement("a");
  link.textContent="Minha área";
  link.href=new URL("../minha-area/",contactLink.href).href;
  link.setAttribute("data-bc-area-link","true");
  nav.insertBefore(link,contactLink);
}
function ensureBCSimulacaoMenuLink(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.querySelector('[data-bc-simulacao-link="true"]'))return;
  const contactLink=Array.from(nav.querySelectorAll("a")).find(function(link){
    return link.textContent.trim()==="Contato";
  });
  if(!contactLink)return;
  const link=document.createElement("a");
  link.textContent="Simulação antes/depois";
  link.href=new URL("../simulacao/",contactLink.href).href;
  link.setAttribute("data-bc-simulacao-link","true");
  nav.insertBefore(link,contactLink);
}
if(!isMobileBeta){
  ensureBCGestaoMenuLink();
  ensureBCInstallMenuLink();
  ensureBCChatMenuLink();
  ensureBCAreaClienteMenuLink();
  ensureBCSimulacaoMenuLink();
}

/* Menu público enxugado: 6 itens principais agrupados, sem remover páginas ou URLs.
   Pré-anamnese, login da gestão e instalar app ficam como links secundários discretos. */
function simplifyPublicDrawer(){
  if(!drawer)return;
  const nav=drawer.querySelector(".drawer-nav");
  if(!nav||nav.dataset.bcSimplified==="true")return;
  const links=Array.from(nav.children).filter(el=>el.tagName==="A");
  const bySlug=slug=>links.find(link=>{
    try{
      const url=new URL(link.getAttribute("href"),window.location.href);
      return url.pathname.replace(/\/index\.html$/,"").replace(/\/+$/,"").split("/").pop()===slug;
    }catch{return false;}
  });
  const home=links.find(link=>link.textContent.trim()==="Início");
  const contact=bySlug("contato");
  const campaigns=bySlug("campanhas")||document.createElement("a");
  if(contact){
    campaigns.href=new URL(isMobileBeta?"../campanhas/index.html":"../campanhas/",contact.href).href;
    campaigns.textContent="Campanhas";
    campaigns.dataset.bcCampaignsLink="true";
  }
  const treatments=["protocolos","procedimentos","resultados","valores"].map(bySlug).filter(Boolean);
  const clinic=["clinica","equipe","mel","ambiente"].map(bySlug).filter(Boolean);
  if(!home||!contact||!treatments.length||!clinic.length)return;

  const used=new Set([home,contact,campaigns,...treatments,...clinic]);
  const activePath=window.location.pathname.replace(/\/index\.html$/,"").replace(/\/+$/,"");
  const campaignsPath=new URL(campaigns.href).pathname.replace(/\/+$/,"");
  if(activePath===campaignsPath||activePath.startsWith(campaignsPath+"/")){
    campaigns.classList.add("active");
    if(activePath===campaignsPath)campaigns.setAttribute("aria-current","page");
  }
  const matchesPage=link=>{
    const path=new URL(link.getAttribute("href"),window.location.href).pathname;
    return path.replace(/\/index\.html$/,"").replace(/\/+$/,"")===activePath;
  };
  const group=(label,items)=>{
    const details=document.createElement("details");
    details.className="bc-drawer-group";
    const summary=document.createElement("summary");
    summary.textContent=label;
    const content=document.createElement("div");
    content.className="bc-drawer-submenu";
    items.forEach(link=>content.appendChild(link));
    details.append(summary,content);
    details.open=items.some(matchesPage);
    return details;
  };
  const agendar=bySlug("agenda")||document.createElement("a");
  agendar.href=new URL(isMobileBeta?"../agenda/index.html":"../agenda/",contact.href).href;
  agendar.textContent="Agendar";
  agendar.classList.add("bc-drawer-primary-action");
  agendar.dataset.bcAgendarLink="true";
  used.add(agendar);

  const pre=bySlug("agendamento");
  if(pre){pre.textContent="Pré-anamnese";pre.hash="preAnamneseForm";}
  const login=links.find(link=>link.dataset.bcGestaoLink==="true");
  if(login)login.textContent="Login BC Gestão";
  const install=links.find(link=>link.dataset.bcInstallLink==="true");
  const secondary=[pre,login,install,...links.filter(link=>!used.has(link)&&link!==pre&&link!==login&&link!==install)]
    .filter(Boolean);
  nav.replaceChildren(home,campaigns,group("Tratamentos",treatments),group("A BC",clinic),agendar,contact);
  if(secondary.length){
    const row=document.createElement("div");
    row.className="bc-drawer-secondary-row";
    secondary.forEach(link=>{link.classList.add("bc-drawer-secondary");row.appendChild(link);});
    nav.appendChild(row);
  }
  nav.dataset.bcSimplified="true";
}
simplifyPublicDrawer();

function setMenu(open){
  if(!toggle||!drawer||!overlay)return;
  toggle.classList.toggle("is-open",open);
  drawer.classList.toggle("is-open",open);
  overlay.classList.toggle("is-open",open);
  toggle.setAttribute("aria-expanded",String(open));
  toggle.setAttribute("aria-label",open?"Fechar menu":"Abrir menu");
  const wasOpen=drawer.getAttribute("aria-hidden")==="false";
  drawer.inert=!open;
  drawer.setAttribute("aria-hidden",String(!open));
  if(open)closeButton?.focus?.();
  else if(wasOpen)toggle.focus?.();
  overlay.setAttribute("aria-hidden",String(!open));
  document.body.classList.toggle("menu-open",open);
}
function closeMenu(){setMenu(false)}

if(toggle){
  toggle.addEventListener("click",function(){
    setMenu(!drawer.classList.contains("is-open"));
  });
}
if(closeButton)closeButton.addEventListener("click",closeMenu);
if(overlay)overlay.addEventListener("click",closeMenu);
if(drawer){
  drawer.querySelectorAll("a").forEach(function(link){
    link.addEventListener("click",closeMenu);
  });
}
document.addEventListener("keydown",function(event){
  if(!drawer?.classList.contains("is-open"))return;
  if(event.key==="Escape")closeMenu();
  if(event.key==="Tab"){
    const targets=Array.from(drawer.querySelectorAll("a[href],button,summary")).filter(el=>el.getClientRects().length);
    const first=targets[0],last=targets.at(-1);
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});

const currentPath=window.location.pathname.replace(/index\.html$/,"");
if(drawer){
  drawer.querySelectorAll("a").forEach(function(link){
    const href=link.getAttribute("href");
    if(!href||href.indexOf("http")===0)return;
    const absolute=new URL(href,window.location.href).pathname.replace(/index\.html$/,"");
    if(absolute===currentPath)link.classList.add("active");
  });
}

function ensureBCFooter(){
  if(document.querySelector('footer[data-bc-footer="home"]'))return;
  if(document.querySelector('footer[data-bc-footer="campaigns"]'))return;
  const existing=document.querySelector("footer.footer");
  let footer=document.querySelector("footer.site-footer-bc");
  if(existing){
    footer=existing;
    footer.className="site-footer-bc";
  }
  if(!footer){
    footer=document.createElement("footer");
    footer.className="site-footer-bc";
    const wa=document.querySelector(".whatsapp-float");
    if(wa&&wa.parentNode) wa.parentNode.insertBefore(footer,wa);
    else document.body.appendChild(footer);
  }
  footer.setAttribute("aria-label","Informações e contato da BC Estética Avançada");
  footer.innerHTML="\n<footer class=\"site-footer-bc\" aria-label=\"Informações e contato da BC Estética Avançada\">\n  <div class=\"bc-footer-grid\">\n    <section>\n      <span class=\"bc-footer-kicker\">BC Estética Avançada</span>\n      <h2 class=\"bc-footer-title\">Menos achismo. Mais ciência.</h2>\n      <p class=\"bc-footer-copy\">Avaliação individualizada, planejamento e uma experiência de cuidado pensada para cada pessoa.</p>\n      <div class=\"bc-footer-actions\">\n        <a class=\"bc-footer-action wa\" href=\"https://wa.me/5531995184110\" target=\"_blank\" rel=\"noopener\" aria-label=\"Falar com a BC Estética pelo WhatsApp\">\n          <span aria-hidden=\"true\">◉</span> WhatsApp\n        </a>\n        <a class=\"bc-footer-action\" href=\"https://www.bcesteticaavancada.com.br/agendamento/#preAnamneseForm\">\n          Faça sua Anamnese <span>(Pré-avaliação)</span>\n        </a>\n        <a class=\"bc-footer-action\" href=\"https://www.bcesteticaavancada.com.br/conversa/\">\n          Falar com a BC <span>(chat da clínica)</span>\n        </a>\n        <a class=\"bc-footer-action\" href=\"https://www.bcesteticaavancada.com.br/minha-area/\">\n          Minha área <span>(horários e dados)</span>\n        </a>\n      </div>\n    </section>\n\n    <section>\n      <span class=\"bc-footer-label\">Onde estamos</span>\n      <p class=\"bc-footer-address\">Rua Gávea, 358 — Loja 02 — 2º andar<br>Nova Suissa, Belo Horizonte — MG</p>\n      <div style=\"height:18px\"></div>\n      <span class=\"bc-footer-label\">Contato</span>\n      <div class=\"bc-footer-contact\">\n        <a href=\"tel:+5531995184110\">(31) 99518-4110</a>\n        <a href=\"mailto:bcesteticaav@gmail.com\">bcesteticaav@gmail.com</a>\n      </div>\n    </section>\n\n    <section>\n      <span class=\"bc-footer-label\">Localização</span>\n      <div class=\"bc-footer-map\">\n        <iframe\n          title=\"Mapa da localização da BC Estética Avançada\"\n          src=\"https://www.google.com/maps?q=Rua%20G%C3%A1vea%2C%20358%2C%20Loja%2002%2C%202%C2%BA%20andar%2C%20Nova%20Suissa%2C%20Belo%20Horizonte%2C%20MG&output=embed\"\n          loading=\"lazy\"\n          referrerpolicy=\"no-referrer-when-downgrade\"\n          allowfullscreen>\n        </iframe>\n        <a class=\"bc-footer-map-link\" href=\"https://share.google/eh2hDmG6O5gNHK10i\" target=\"_blank\" rel=\"noopener\">\n          Abrir no Google Maps\n        </a>\n      </div>\n    </section>\n  </div>\n  <div class=\"bc-footer-bottom\">\n    <span>BC Estética Avançada • Belo Horizonte — MG</span>\n    <span>Atendimento: segunda a sábado, 09h às 19h, com intervalo das 12h às 13h</span>\n  </div>\n</footer>";
}
ensureBCFooter();

window.BCMenuReady=true;

/* Service worker público (preparação TWA/PWA): registrado somente nas
   páginas públicas que carregam este script, nunca na agenda, no
   agendamento/pré-anamnese, na gestão ou no app beta. O próprio
   service-worker.js também ignora esses caminhos e qualquer API. */
(function registerBCPublicServiceWorker(){
  if(isMobileBeta)return;
  if(!window.navigator||!("serviceWorker" in window.navigator))return;
  if(window.location.protocol!=="https:")return;
  var path=window.location.pathname;
  var blocked=["/agenda/","/agendamento/","/gestao/","/admin/","/backup/"];
  if(blocked.some(function(prefix){return path.indexOf(prefix)===0;}))return;
  window.addEventListener("load",function(){
    window.navigator.serviceWorker.register("/service-worker.js",{scope:"/"}).catch(function(){});
  });
})();
