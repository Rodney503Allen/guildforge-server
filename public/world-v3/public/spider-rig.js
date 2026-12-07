export function createSpiderRig(PIXI,art){
 const root=new PIXI.Container(),legs=new PIXI.Graphics(),body=PIXI.Sprite.from('/world-v3/assets/spider/body.png');
 root.addChild(legs,body);body.anchor.set(.5,1);body.width=64;body.height=64;art.visible=false;art.parent.addChildAt(root,art.parent.getChildIndex(art)+1);
 return {root,legs,body,clock:0,blend:0,phase:0};
}
export function animateSpiderRig(r,m,dt){
 const now=performance.now(),moving=!m.dead&&Math.hypot(m.tx-m.sprite.x,m.ty-m.sprite.y)>1.5;
 r.clock+=dt;r.blend+=(Number(moving)-r.blend)*(1-Math.exp(-dt*12));r.phase+=dt*14*r.blend;
 const death=m.dead?Math.min(1,Math.max(0,(now-m.deathStart)/650)):0;
 const attack=!m.dead&&now<m.attackEnd?Math.max(0,Math.min(1,(now-m.attackStart)/550)):0;
 const wind=attack>0&&attack<.32?Math.sin(attack/.32*Math.PI/2):0;
 const strike=attack>=.32?Math.sin((attack-.32)/.68*Math.PI):0;
 const bob=Math.sin(r.phase*2)*1.1*r.blend+Math.sin(r.clock*3)*.45+death*5-wind*3+strike*2;
 r.body.y=bob+strike*5;r.body.scale.y=Math.abs(r.body.scale.x)*(1-death*.22);r.root.alpha=1-Math.max(0,(death-.7)/.3);r.legs.clear();
 for(const side of [-1,1])for(let i=0;i<4;i++){
  const phase=r.phase+(i%2)*Math.PI+(side===1?Math.PI:0),swing=Math.sin(phase)*5*r.blend,lift=Math.max(0,Math.cos(phase))*4*r.blend;
  const hipX=side*(5+i*.7),hipY=-31+i*4+bob,spread=(i===0?19:i===3?18:25)*(1-death*.62),kneeX=side*spread,kneeY=-37+i*6+swing*.5-death*2-(i===3?wind*10:0),footX=side*(spread+(i===3?3:5)),footY=-18+i*5+swing-lift-death*8+(i===3?strike*8-wind*8:0);
  const g=r.legs;g.lineStyle(4,0x171c19,1).moveTo(hipX,hipY).lineTo(kneeX,kneeY).lineTo(footX,footY);g.lineStyle(2.2,0x55574e,1).moveTo(hipX,hipY).lineTo(kneeX,kneeY).lineTo(footX,footY);g.lineStyle(.8,0xa49b8d,.8).moveTo(kneeX,kneeY).lineTo(footX,footY);g.lineStyle(0).beginFill(0x353932).drawCircle(kneeX,kneeY,2).endFill();
 }
}
