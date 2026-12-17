import type { BrowserGameDocument } from '@common-arcade/protocol'

/** Local Studio simulation only. Hosted presentations never include this runner.
 * The saved rules execute inside the same opaque-origin iframe as creator UI,
 * never in the Studio host. Live authority remains the sandboxed match worker.
 */
export function managedPreviewRuntime(document: BrowserGameDocument): string {
  if (document.runtime?.kind !== 'sandboxed-script') return ''
  const source = document.files.find(
    (file) => file.path === document.runtime!.entryFile,
  )!.content
  const roster = (
    document.play?.roles ?? [
      { id: 'player', count: document.play?.seats.default ?? 2 },
    ]
  )
    .flatMap((role) =>
      Array.from({ length: role.count }, () => ({
        role: role.id,
        ...('team' in role && role.team ? { team: role.team } : {}),
      })),
    )
    .map((seat, i) => ({ ...seat, seatId: `seat-${i + 1}` }))
  return `
async function installManagedPreview(){
  const rules=(()=>{const globalThis={arcadePrepared:null};${source}\n;return {game:globalThis.arcadeGame,scope:globalThis}})();
  const game=rules.game;
  const api=window.arcade;
  if(typeof api?.render!=='function')throw Error('Managed presentation must define window.arcade.render.');
  const render=api.render.bind(api);
  const roster=${JSON.stringify(roster).replace(/</g, '\\u003c')};
  const clone=value=>JSON.parse(JSON.stringify(value));
  const initialization={matchId:'mat_studio_preview',seed:'arcade-preview-seed',configuration:{},roster};
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value)}return value};
  rules.scope.arcadePrepared=freeze(clone(game.prepare?game.prepare(clone(initialization)):null));
  // Keep one serialized state per transition. Each rule still gets a private copy.
  let snapshot=JSON.stringify(game.initialize(clone(initialization)));
  const readState=()=>JSON.parse(snapshot);
  let elapsedMs=0,stateSequence=0,eventSequence=0,tick=0,stopped=false;
  const context=seatId=>({matchId:'mat_studio_preview',seatId,stateSequence,eventSequence,elapsedMs,authoritativeTime:new Date(elapsedMs).toISOString()});
  const legalBySeat=new Map;
  let outcome,checked=false;
  const result=()=>{if(!checked){outcome=game.result(readState());checked=true}return outcome};
  const observe=seatId=>game.observe(readState(),seatId,context(seatId));
  const availableFor=seatId=>legalBySeat.get(seatId)??observe(seatId).legalActions;
  const draw=()=>{
    if(stopped)return;
    const observation=observe(roster[0].seatId),ended=!!result();
    render(observation.visibleState,{observation,inputEnabled:!ended,match:{id:'mat_studio_preview',status:ended?'completed':'running',seats:roster.map(s=>({id:s.seatId,role:s.role}))},preview:true});
  };
  let drawPending=false;const scheduleDraw=()=>{if(drawPending)return;drawPending=true;requestAnimationFrame(()=>{drawPending=false;draw()})};
  const transition=next=>{
    snapshot=JSON.stringify(next.state);checked=false;legalBySeat.clear();
    stateSequence++;eventSequence+=(next.events??[]).length;scheduleDraw();
  };
  api.seats=()=>roster.map((s,i)=>({id:s.seatId,label:'Player '+(i+1)}));
  api.observe=seatId=>{
    const o=observe(seatId),visible={...o.visibleState},context=visible.arcadeDecisionContext;
    // The policy asks for actions immediately after observations. Keep only
    // legal actions, isolated from objects passed to presentation code.
    legalBySeat.set(seatId,clone(o.legalActions));
    if(context){const ids=new Map(o.legalActions.map(a=>[a.id??a.type,registerAction(a)]));visible.arcadeDecisionContext={...context,actionScores:Object.fromEntries(Object.entries(context.actionScores??{}).map(([id,score])=>[ids.get(id)??id,score])),preferredActions:(context.preferredActions??[]).map(id=>ids.get(id)??id),avoidActions:(context.avoidActions??[]).map(id=>ids.get(id)??id)}}
    const final=result();
    return{...visible,visibleState:visible,feedback:o.feedback??null,result:final==null?final:clone(final),elapsedMs};
  };
  const actionIds=new Map,actionValues=new Map;let nextActionId=0;
  const registerAction=action=>{
    const key=JSON.stringify(action);let id=actionIds.get(key);
    if(!id){if(actionIds.size>=4096){actionIds.clear();actionValues.clear()}id='managed-'+(++nextActionId);actionIds.set(key,id);actionValues.set(id,clone(action))}
    return id;
  };
  api.actions=seatId=>{
    if(result())return [];
    const available=availableFor(seatId);
    const byId=new Map;
    for(const action of available){const id=action?.id??action?.type;if(id!=null&&!byId.has(id))byId.set(id,action)}
    return available.map((action,i)=>{
      const release=byId.get(action?.control?.releaseActionId);
      return{id:registerAction(action),label:action?.label??action?.type??('Action '+(i+1)),...(action?.control?{control:{...action.control,releaseActionId:release===undefined?undefined:registerAction(release)}}:{})};
    });
  };
  api.step=(input,seatId)=>{
    if(stopped||result())return false;
    const action=seatId===undefined?input:actionValues.get(input);
    seatId??=roster[0].seatId;
    if(action===undefined)return false;
    const rejected=game.validateAction(readState(),clone(action),context(seatId));
    if(rejected!==null&&rejected!==undefined&&rejected!==true)return false;
    transition(game.applyAction(readState(),clone(action),context(seatId)));return true;
  };
  const submit=api.step;
  api.release=seatId=>{
    const available=availableFor(seatId);
    const releaseIds=new Set(available.map(action=>action?.control?.releaseActionId).filter(Boolean));
    for(const action of available)if(releaseIds.has(action?.id??action?.type))submit(registerAction(action),seatId);
  };
  draw();
  const loadingArtwork=artwork.wait(scheduleDraw);
  if(loadingArtwork){await loadingArtwork;draw()}
  const deltaMs=1000/${document.runtime.tickRate};
  const timer=${document.play?.mode === 'realtime' || document.play?.mode === 'hybrid'}?setInterval(()=>{
    if(stopped||result()){clearInterval(timer);return}
    try{const next=game.tick(readState(),{matchId:'mat_studio_preview',tick:++tick,stateSequence,eventSequence,elapsedMs,deltaMs});elapsedMs+=deltaMs;transition(next)}
    catch(error){clearInterval(timer);window.__arcadeRuntime={status:'error',message:String(error?.message??error)}}
  },deltaMs):undefined;
  window.addEventListener('message',event=>{if(event.source===window.parent&&event.data?.type==='arcade.authoritative-state'){stopped=true;clearInterval(timer)}});
}
await installManagedPreview();
`
}
