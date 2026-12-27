/* Piloto interno da Maya IA na BC Gestão: nasce DESLIGADO.
   Com false, o painel se comporta exatamente como hoje e nenhuma chamada
   à função maya-ia é feita. Para ligar o piloto (depois do deploy da função
   e dos secrets no Supabase), troque para true num PR aprovado. */
export const MAYA_IA_PILOTO = false;
