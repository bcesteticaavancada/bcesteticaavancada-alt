import {getPushPublicKey,savePushSubscription,removePushSubscription} from './return-reminders-api.js';

// Push no PWA (retornos + chat) seguindo o requisito da Apple:
// Notifications API + Push API + Service Worker, com a solicitação de
// permissão nascendo diretamente do toque no botão. No iOS o push só
// existe no app adicionado à Tela de Início e aberto pelo ícone.
export function isIosDevice(env=globalThis){
 const ua=env.navigator?.userAgent??'';
 // iPad moderno se apresenta como Mac, mas tem toque e standalone próprio.
 return /iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&env.navigator?.maxTouchPoints>1);
}
export function isStandaloneApp(env=globalThis){
 if(env.navigator?.standalone===true)return true;
 try{return Boolean(env.matchMedia?.('(display-mode: standalone)')?.matches);}catch{return false;}
}
export function pushAvailability(env=globalThis){
 if(!env.isSecureContext)return 'Abra o BC Gestão pelo endereço seguro https://www.bcesteticaavancada.com.br/.';
 const ios=isIosDevice(env);
 if(ios&&!isStandaloneApp(env))return 'No iPhone, o aviso só funciona no app instalado: toque em Compartilhar → Adicionar à Tela de Início e abra o BC pelo ícone. Seus lembretes continuam disponíveis nesta tela.';
 if(!env.navigator?.serviceWorker||!env.PushManager||!env.Notification)return ios
  ? 'Este iPhone ainda não oferece notificações para o app da BC. Atualize o iOS e abra o BC pelo ícone da Tela de Início. Seus lembretes continuam disponíveis nesta tela.'
  : 'Este navegador não oferece notificações para o app da BC. Seus lembretes continuam disponíveis nesta tela.';
 if(env.Notification.permission==='denied')return ios
  ? 'As notificações do BC estão bloqueadas neste iPhone. Libere em Ajustes → Notificações → BC Estética e tente de novo. Seus lembretes continuam nesta tela.'
  : 'As notificações estão bloqueadas nas configurações deste navegador. Seus lembretes continuam nesta tela.';
 return '';
}
function keyBytes(value){
 const base64=value.replaceAll('-','+').replaceAll('_','/');
 const padded=base64+'='.repeat((4-(base64.length%4))%4);
 const raw=atob(padded);
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function waitForActiveWorker(registration){
 if(!registration||registration.active)return;
 const worker=registration.installing||registration.waiting;
 if(!worker?.addEventListener)return;
 await new Promise(resolve=>{
  const timer=setTimeout(resolve,10000);
  worker.addEventListener('statechange',()=>{
   if(worker.state==='activated'||registration.active){clearTimeout(timer);resolve();}
  });
 });
}
// Chamado diretamente no clique, sem await/fetch/RPC antes: a permissão
// precisa nascer do gesto do usuário (exigência do Safari/iOS). Esta
// função NÃO é async de propósito — requestPermission é invocado de
// forma síncrona, ainda dentro do gesto, e o restante segue na Promise.
export function beginEnableReturnPush({client,env=globalThis}={}){
 const unavailable=pushAvailability(env);
 if(unavailable)return Promise.reject(Error(unavailable));
 const permissionRequest=env.Notification.requestPermission();
 return (async()=>{
  const permission=await permissionRequest;
  if(permission!=='granted')throw Error('Permissão não concedida. O lembrete permanece na gestão.');
  const publicKey=await getPushPublicKey({client});if(!publicKey)throw Error('Notificações do aparelho ainda estão sendo configuradas. Use a caixa de lembretes.');
  const registration=await env.navigator.serviceWorker.register('/gestao/return-reminder-sw.js',{scope:'/gestao/'});
  await waitForActiveWorker(registration);
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(publicKey)});
  await savePushSubscription({client,subscription:subscription.toJSON()});return subscription;
 })();
}
export function enableReturnPush(options={}){
 return beginEnableReturnPush(options);
}
// Estado do push neste aparelho, para a tela de ativação do chat.
// A mesma inscrição serve lembretes de retorno e avisos do chat.
export async function pushDeviceState(env=globalThis){
 const unavailable=pushAvailability(env);
 if(unavailable)return {supported:false,permission:env.Notification?.permission??'default',subscribed:false,unavailable};
 try{
  const registration=await env.navigator.serviceWorker.getRegistration('/gestao/');
  const subscription=await registration?.pushManager?.getSubscription();
  return {supported:true,permission:env.Notification.permission,subscribed:Boolean(subscription),unavailable:''};
 }catch{return {supported:true,permission:env.Notification.permission,subscribed:false,unavailable:''};}
}
export async function disableReturnPush({client,env=globalThis}={}){
 if(!env.navigator?.serviceWorker)return;
 const registration=await env.navigator.serviceWorker.getRegistration('/gestao/');
 const subscription=await registration?.pushManager?.getSubscription();if(!subscription)return;
 await removePushSubscription({client,endpoint:subscription.endpoint});await subscription.unsubscribe();
}
