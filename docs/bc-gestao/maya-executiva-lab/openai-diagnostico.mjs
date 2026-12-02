import {pathToFileURL} from 'node:url';
import {externalStopped} from './bridge-ledger.mjs';
import {listOpenAIModels,ProviderError} from './bridge-providers.mjs';

export async function diagnose(env,options){
  if(externalStopped(env))throw new ProviderError('kill');
  const models=await listOpenAIModels(env.OPENAI_API_KEY,options);
  return {autenticacao:'ok',modelos:models,modelo_configurado:env.OPENAI_MODEL?models.includes(env.OPENAI_MODEL):null,
    saldo:'conferir_na_organizacao',faturamento:'https://platform.openai.com/settings/organization/billing/overview',geracoes:0};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {console.log(JSON.stringify(await diagnose(process.env),null,2));}
  catch(error){console.error(JSON.stringify({autenticacao:'indisponivel',motivo:error.code||'indisponivel',status:error.status||null,geracoes:0}));process.exitCode=1;}
}
