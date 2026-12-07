export function createSpeechRenderer({PIXI,world,player,remote,getState}) {
// Overhead chat is a presentation-only layer, independent of combat and movement.
const speechLayer=new PIXI.Container();world.addChild(speechLayer);
const speech=new Map();
function removeSpeech(id){const b=speech.get(id);if(b){b.view.destroy({children:true});speech.delete(id);}}
function clearSpeech(){for(const id of speech.keys())removeSpeech(id);}
function showSpeech(p){const {x,y,halted}=getState();if(halted)return;const id=Number(p.playerId),self=id===Number(player.id??player.playerId??player.player_id),q=self?{x,y}:remote.get(id);if(!q||Math.hypot(q.x-x,q.y-y)>500)return;const message=String(p.message||'').trim().slice(0,240);if(!message)return;removeSpeech(id);const view=new PIXI.Container(),text=new PIXI.Text(message,{fontFamily:'Arial',fontSize:13,fill:0xffeed2,wordWrap:true,wordWrapWidth:210,breakWords:true,align:'center',lineHeight:17});text.anchor.set(.5,1);text.y=-8;const w=text.width+20,h=text.height+16;const bg=new PIXI.Graphics();bg.lineStyle(1,0xb69a6b,.9).beginFill(0x171b18,.94).drawRoundedRect(-w/2,-h,w,h,7).endFill();bg.beginFill(0x171b18,.94).drawPolygon([-6,0,6,0,0,7]).endFill();view.addChild(bg,text);speechLayer.addChild(view);speech.set(id,{view,self,until:performance.now()+Math.min(12000,6000+message.length*25)});view.position.set(q.x,q.y-100);}
function drawSpeech(t){const {x,y}=getState();for(const [id,b] of speech){const q=b.self?{x,y}:remote.get(id);if(t>=b.until||!q||Math.hypot(q.x-x,q.y-y)>500){removeSpeech(id);continue;}b.view.position.set(q.x,q.y-100);b.view.alpha=Math.min(1,(b.until-t)/400);}}
return {clearSpeech,showSpeech,drawSpeech};
}
