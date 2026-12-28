import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  beginEnableReturnPush,
  isIosDevice,
  isStandaloneApp,
  pushAvailability,
  pushDeviceState,
} from '../../gestao/js/return-notifications.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

// Chave pública VAPID fictícia: ponto não comprimido de 65 bytes em
// base64url sem padding (87 caracteres), como a real.
const PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)])
  .toString('base64url');

function mockEnv({ permission = 'default', granted = 'granted', ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', standalone = true, order = [] } = {}) {
  const subscription = {
    endpoint: 'https://push.example/abc',
    toJSON: () => ({ endpoint: 'https://push.example/abc', keys: {} }),
  };
  const registration = {
    active: {},
    pushManager: {
      getSubscription: async () => null,
      subscribe: async (options) => { order.push(['subscribe', options]); return subscription; },
    },
  };
  return {
    isSecureContext: true,
    navigator: {
      userAgent: ua,
      standalone,
      maxTouchPoints: 5,
      serviceWorker: {
        register: async (url, options) => { order.push(['register', url, options]); return registration; },
        getRegistration: async () => registration,
      },
    },
    PushManager: function PushManager() {},
    Notification: {
      permission,
      requestPermission: () => { order.push(['requestPermission']); return Promise.resolve(granted); },
    },
    matchMedia: () => ({ matches: standalone }),
  };
}

function mockClient(order) {
  return {
    rpc: async (name, payload) => {
      order.push(['rpc', name]);
      if (name === 'bc_return_push_public_key') return { data: PUBLIC_KEY, error: null };
      return { data: true, error: null };
    },
  };
}

test('permissão nasce síncrona do gesto, antes de qualquer RPC ou registro', async () => {
  const order = [];
  const env = mockEnv({ order });
  const pending = beginEnableReturnPush({ client: mockClient(order), env });
  // Ainda no mesmo tick do clique: só a permissão foi pedida.
  assert.deepEqual(order, [['requestPermission']]);
  const subscription = await pending;
  assert.equal(subscription.endpoint, 'https://push.example/abc');
  assert.deepEqual(order.map(([kind, name]) => (kind === 'rpc' ? `rpc:${name}` : kind)), [
    'requestPermission',
    'rpc:bc_return_push_public_key',
    'register',
    'subscribe',
    'rpc:bc_return_push_subscribe',
  ]);
  const [, swUrl, swOptions] = order.find(([kind]) => kind === 'register');
  assert.equal(swUrl, '/gestao/return-reminder-sw.js');
  assert.deepEqual(swOptions, { scope: '/gestao/' });
  const [, subscribeOptions] = order.find(([kind]) => kind === 'subscribe');
  assert.equal(subscribeOptions.userVisibleOnly, true);
  // applicationServerKey VAPID decodificada com padding: 65 bytes, 0x04.
  assert.equal(subscribeOptions.applicationServerKey.length, 65);
  assert.equal(subscribeOptions.applicationServerKey[0], 4);
});

test('permissão negada ou dispensada não inscreve nem chama RPC', async () => {
  for (const granted of ['denied', 'default']) {
    const order = [];
    await assert.rejects(
      beginEnableReturnPush({ client: mockClient(order), env: mockEnv({ order, granted }) }),
      /Permissão não concedida/,
    );
    assert.deepEqual(order, [['requestPermission']]);
  }
});

test('iPhone fora da Tela de Início recebe instrução clara e nada é pedido', async () => {
  const order = [];
  const env = mockEnv({ order, standalone: false });
  assert.match(pushAvailability(env), /Compartilhar → Adicionar à Tela de Início/);
  await assert.rejects(
    beginEnableReturnPush({ client: mockClient(order), env }),
    /Adicionar à Tela de Início/,
  );
  assert.deepEqual(order, []);
  const state = await pushDeviceState(env);
  assert.equal(state.supported, false);
  assert.match(state.unavailable, /abra o BC pelo ícone/);
});

test('sem PushManager a mensagem distingue iPhone de navegador comum', () => {
  const ios = mockEnv({});
  delete ios.PushManager;
  assert.match(pushAvailability(ios), /Atualize o iOS/);
  const desktop = mockEnv({ ua: 'Mozilla/5.0 (X11; Linux x86_64)', standalone: false });
  delete desktop.PushManager;
  assert.match(pushAvailability(desktop), /Este navegador não oferece/);
});

test('permissão bloqueada orienta Ajustes no iPhone', () => {
  assert.match(pushAvailability(mockEnv({ permission: 'denied' })), /Ajustes → Notificações → BC Estética/);
  const desktop = mockEnv({ permission: 'denied', ua: 'Mozilla/5.0 (Windows NT 10.0)', standalone: false });
  assert.match(pushAvailability(desktop), /configurações deste navegador/);
});

test('detecção de iOS e de app instalado', () => {
  assert.equal(isIosDevice(mockEnv({})), true);
  assert.equal(isIosDevice(mockEnv({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' })), true);
  assert.equal(isIosDevice(mockEnv({ ua: 'Mozilla/5.0 (Linux; Android 14)' })), false);
  assert.equal(isStandaloneApp(mockEnv({ standalone: true })), true);
  assert.equal(isStandaloneApp(mockEnv({ standalone: false })), false);
});

test('botões chamam beginEnableReturnPush direto no clique, sem await antes', async () => {
  const chat = await read('../../gestao/js/chat-panel.js');
  assert.match(chat, /addEventListener\('click', \(\) => \{\s*\/\/ Sem await antes[^\n]*\n\s*const enabling = beginEnableReturnPush\(\{ client \}\);/);
  const returns = await read('../../gestao/js/return-reminders-panel.js');
  assert.match(returns, /const enabling=push\?beginEnableReturnPush\(\{client\}\):null;/);
  const core = await read('../../gestao/js/return-notifications.js');
  // requestPermission síncrono, antes do primeiro await do fluxo.
  const begin = core.slice(core.indexOf('export function beginEnableReturnPush'));
  assert.ok(begin.indexOf('requestPermission()') < begin.indexOf('await '));
  assert.doesNotMatch(begin.slice(0, begin.indexOf('requestPermission()')), /await|getPushPublicKey|register\(/);
});

test('service worker tem push e notificationclick com escopo da gestão', async () => {
  const sw = await read('../../gestao/return-reminder-sw.js');
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /showNotification/);
  assert.match(sw, /addEventListener\('notificationclick'/);
  const manifest = JSON.parse(await read('../../manifest.webmanifest'));
  assert.equal(manifest.display, 'standalone');
});
