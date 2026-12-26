/* M21m Card & Photo-Mode Capture with Automatic Human+Hand Foreground Occlusion.
 * Works on ALL phones & browsers (Chrome, Samsung Internet, iOS Safari).
 */
(function(root){
 'use strict';
 let token=0,resultUrl=null,photoHuman=null;

 function ensurePhotoHuman(){
    if(!root.SpiritHumanOcclusion)return null;
    if(!photoHuman){
      photoHuman=root.SpiritHumanOcclusion.createEngine({vendorBase:'./vendor/mediapipe',preferGpu:true,minIntervalMs:0});
      void photoHuman.load();
    }
    return photoHuman;
 }

 function coverRect(sourceWidth,sourceHeight,width,height){
    if(![sourceWidth,sourceHeight,width,height].every(v=>Number.isFinite(v)&&v>0))throw Error('Camera frame not ready.');
    const scale=Math.max(width/sourceWidth,height/sourceHeight),w=sourceWidth*scale,h=sourceHeight*scale;
    return{left:(width-w)/2,top:(height-h)/2,width:w,height:h};
 }
 function outputSize(width,height,dpr,maxPixels=4000000){
    if(![width,height,maxPixels].every(v=>Number.isFinite(v)&&v>0))throw Error('Invalid photo size.');
    const scale=Math.min(Math.max(1,dpr||1),Math.sqrt(maxPixels/(width*height)));
    return{width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),scale};
 }
 function close(){
    token++;
    if(resultUrl){URL.revokeObjectURL(resultUrl);resultUrl=null;}
    if(root.document){
      document.getElementById('photo-preview').hidden=true;
      document.getElementById('photo-image').removeAttribute('src');
      document.getElementById('photo-save').removeAttribute('href');
    }
 }
 async function capture(scene,video){
    if(!video||video.readyState<2||!video.videoWidth)throw Error('Camera frame not ready. Start AR first.');
    const ticket=++token,size=outputSize(innerWidth,innerHeight,devicePixelRatio);
    const out=document.createElement('canvas');out.width=size.width;out.height=size.height;
    const ctx=out.getContext('2d'),scaleX=size.width/innerWidth,scaleY=size.height/innerHeight;
    let rect=video.getBoundingClientRect();if(!rect.width||!rect.height)rect=coverRect(video.videoWidth,video.videoHeight,innerWidth,innerHeight);
    ctx.drawImage(video,rect.left*scaleX,rect.top*scaleY,rect.width*scaleX,rect.height*scaleY);

    // Render 3D monster into intermediate canvas so we can cut out foreground human body & hands
    scene.object3D.updateMatrixWorld(true);scene.renderer.render(scene.object3D,scene.camera);
    const canvas=scene.canvas,view=canvas.getBoundingClientRect();
    const fg=document.createElement('canvas');fg.width=size.width;fg.height=size.height;
    const fgCtx=fg.getContext('2d');
    fgCtx.drawImage(canvas,view.left*scaleX,view.top*scaleY,view.width*scaleX,view.height*scaleY);

    // Apply Human+Hand foreground occlusion in Photo/Detach mode (zero wall/furniture clipping!)
    const isDetachedMode = root.document?.body?.dataset?.detached === '1';
    if(isDetachedMode){
      const eng=ensurePhotoHuman();
      if(eng){
        if(!eng.ready && !eng.failed){
          await Promise.race([eng.load(), new Promise(r=>setTimeout(r,2200))]);
        }
        if(eng.ready){
          try{
            const aspect=size.width/Math.max(1,size.height);
            const mw=aspect<1?Math.max(96,Math.round(320*aspect)):320;
            const mh=aspect<1?320:Math.max(96,Math.round(320/aspect));
            const inp=document.createElement('canvas');inp.width=mw;inp.height=mh;
            inp.getContext('2d').drawImage(out,0,0,mw,mh);
            const res=eng.processCanvas(inp,performance.now(),true);
            if(res && res.coverage>0.002){
              const maskC=document.createElement('canvas');maskC.width=mw;maskC.height=mh;
              const mCtx=maskC.getContext('2d'),md=mCtx.createImageData(mw,mh);
              for(let i=0;i<res.data.length;i++){
                md.data[i*4]=255;md.data[i*4+1]=255;md.data[i*4+2]=255;md.data[i*4+3]=res.data[i];
              }
              mCtx.putImageData(md,0,0);
              fgCtx.globalCompositeOperation='destination-out';
              fgCtx.drawImage(maskC,0,0,size.width,size.height);
              fgCtx.globalCompositeOperation='source-over';
            }
          }catch(_){}
        }
      }
    }

    ctx.drawImage(fg,0,0);
    const blob=await new Promise((resolve,reject)=>out.toBlob(b=>b?resolve(b):reject(Error('Unable to generate photo.')),'image/png'));
    if(ticket!==token)return false;
    if(resultUrl)URL.revokeObjectURL(resultUrl);resultUrl=URL.createObjectURL(blob);
    const image=document.getElementById('photo-image'),save=document.getElementById('photo-save');
    image.src=resultUrl;save.href=resultUrl;save.download='SEALRIT_'+Date.now()+'.png';
    document.getElementById('photo-preview').hidden=false;
    return{width:out.width,height:out.height};
 }
 root.SpiritPhoto={coverRect,outputSize,capture,close,cancel:close,warmHuman:ensurePhotoHuman};
 if(typeof module!=='undefined'&&module.exports)module.exports=root.SpiritPhoto;
})(typeof window==='undefined'?globalThis:window);
