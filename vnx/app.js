/* VNX production interaction layer. Sensitive records are never written to browser storage. */
(function () {
  'use strict';
  const cfg = window.VNX_CONFIG || {};
  const client = (cfg.url && cfg.publishableKey && window.supabase)
    ? window.supabase.createClient(cfg.url, cfg.publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
    : null;
  const baseFleet = typeof vehicles !== 'undefined' ? vehicles.map(v => structuredClone(v)) : [];
  let fleetRows = [];
  const privateKeys = ['vnx_clients','vnx_bookings','vnx_session','vnx_sb_url','vnx_sb_key','vnx_admin_ok'];
  privateKeys.forEach(k => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch {} });
  if (typeof clientsList !== 'undefined') clientsList = [];
  if (typeof bookingsList !== 'undefined') bookingsList = [];
  if (typeof currentClientSession !== 'undefined') currentClientSession = null;
  if (typeof adminUnlocked !== 'undefined') adminUnlocked = false;
  if (typeof uploadedDocs !== 'undefined') Object.keys(uploadedDocs).forEach(k => delete uploadedDocs[k]);

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const msg = (id, text, bad = false) => { const e=$(id); if (!e) return; e.textContent=text; e.className=`text-xs p-3 rounded-xl ${bad?'bg-red-500/20 text-red-300':'bg-gold-500/10 text-gold-300'}`; e.classList.remove('hidden'); };
  const clientReady = () => { if (client) return true; alert('Secure account services are not configured yet. Please contact VNX on +254 794 519 404.'); return false; };
  const userNow = async () => { if (!client) return null; const {data,error}=await client.auth.getUser(); return error?null:data.user; };
  const userProfile = async user => {
    if (!user) return null;
    const {data}=await client.from('profiles').select('id,full_name,phone').eq('id',user.id).maybeSingle();
    return data || {id:user.id,full_name:user.user_metadata?.full_name || user.email || 'Client',phone:user.user_metadata?.phone || ''};
  };
  const isStaff = async () => { if (!client) return false; const {data,error}=await client.from('user_roles').select('role').in('role',['admin','staff']).limit(1).maybeSingle(); return !error && !!data; };
  const updateNav = async () => {
    const u=await userNow(), p=await userProfile(u);
    currentClientSession=p;
    const b=$('navUserBtn'); if (b) b.textContent=p ? `${(p.full_name||'Client').split(' ')[0]} • Account` : 'Sign In / Register';
  };

  window.getSb = () => client;
  window.saveStore = () => {};
  window.loadStore = (key, fallback) => key==='vnx_criteria' ? fallback : fallback;
  window.updateNavUser = () => { updateNav().catch(()=>{}); };

  window.handleClientRegister = async function (event) {
    event.preventDefault(); if (!clientReady()) return;
    const name=$('regName').value.trim(), email=$('regEmail').value.trim().toLowerCase(), phone=$('regPhone').value.trim(), password=$('regPass').value;
    const {data,error}=await client.auth.signUp({email,password,options:{data:{full_name:name,phone},emailRedirectTo:location.origin+'/account'}});
    if (error) return msg('regMsg',error.message,true);
    if (!data.session) return msg('regMsg','Check your email to confirm your account, then sign in.',false);
    await client.from('profiles').upsert({id:data.user.id,full_name:name,phone});
    await updateNav(); renderAccountView();
  };
  window.handleClientLogin = async function (event) {
    event.preventDefault(); if (!clientReady()) return;
    const {data,error}=await client.auth.signInWithPassword({email:$('loginEmail').value.trim().toLowerCase(),password:$('loginPass').value});
    if (error) return msg('loginMsg','Unable to sign in. Check your email and password.',true);
    await updateNav(); renderAccountView();
  };
  window.logoutClient = async function () { if (client) await client.auth.signOut(); currentClientSession=null; await updateNav(); renderAccountView(); };
  window.renderAccountView = async function () {
    const auth=$('accountAuthBox'),dash=$('accountDashboard'),u=await userNow();
    if (!u) { auth.classList.remove('hidden'); dash.classList.add('hidden'); return; }
    auth.classList.add('hidden'); dash.classList.remove('hidden');
    const p=await userProfile(u); currentClientSession=p;
    $('accUserName').textContent=p.full_name || 'Client'; $('accUserMeta').textContent=`${u.email || ''} • ${p.phone || ''}`;
    $('accUserRating').textContent='—';
    const {data,error}=await client.from('bookings').select('id,booking_ref,vehicle_name,pickup_city,pickup_date,return_date,deposit_kes,deposit_paid,status').order('created_at',{ascending:false});
    if (error) { $('accBookingsList').textContent='Bookings are temporarily unavailable.'; return; }
    $('accBookingsList').innerHTML=(data||[]).length ? data.map(b=>`<div class="bg-black border border-white/10 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"><div><div class="font-bold text-white">${esc(b.vehicle_name)} <span class="text-gold-400">(${esc(b.booking_ref)})</span></div><div class="text-xs text-platinum-400">${esc(b.pickup_city)} • ${esc(b.pickup_date)} → ${esc(b.return_date)} • Deposit: ${kes(b.deposit_kes)}</div></div><div class="flex items-center gap-2"><span class="text-[11px] font-bold px-2.5 py-1 rounded-md ${b.deposit_paid?'bg-gold-500/20 text-gold-300':'bg-white/10 text-platinum-300'}">${esc(b.status.replaceAll('_',' '))}</span>${b.deposit_paid&&b.status!=='contract_signed'?`<a href="/new-customer?booking=${encodeURIComponent(b.id)}" class="px-3 py-1.5 rounded-lg bg-gold-500 text-black text-xs font-bold">Submit Docs &amp; Sign Contract →</a>`:''}</div></div>`).join(''):'<div class="text-platinum-400 text-xs">No bookings yet.</div>';
  };
  window.submitRes = async function (event) {
    event.preventDefault(); if (!clientReady()) return;
    const user=await userNow(); if (!user) { alert('Please sign in before requesting a booking.'); navigateTo('account'); return; }
    const needsSupplierCheck=currentResVehicle.availability==='on_request';
    const days=getTripDays(), total=effectiveDaily(currentResVehicle)*days, deposit=Math.round(total*.2);
    const city=$('fleetCity').value==='All'?$('pickupCity').value:$('fleetCity').value;
    const ret=$('returnCity').value==='same'?city:$('returnCity').value;
    const requestNotes=[needsSupplierCheck?'[ON-DEMAND] Supplier availability and final rate pending.':'',$('rNotes').value.trim()].filter(Boolean).join(' — ')||null;
    const row={customer_id:user.id,vehicle_id:currentResVehicle.id,vehicle_name:currentResVehicle.name,rental_mode:rentalMode,pickup_city:city,return_city:ret,pickup_date:$('pickupDate').value,return_date:$('returnDate').value,total_days:days,total_kes:total,deposit_kes:deposit,payment_method:$('rPay').value,notes:requestNotes};
    const {data,error}=await client.from('bookings').insert(row).select('id,booking_ref').single();
    if (error) { alert('We could not save this request. Please try again or contact VNX.'); return; }
    const ref=data.booking_ref, text=encodeURIComponent(needsSupplierCheck?`Hello VNX Drive & Concierge! Booking request ${ref}: ${currentResVehicle.name}, ${city} to ${ret}, ${$('pickupDate').value} to ${$('returnDate').value}. The displayed KES ${total} total is an estimate. Please confirm the supplier vehicle and final rate first; no deposit is due until VNX confirms.`:`Hello VNX Drive & Concierge! Booking request ${ref}: ${currentResVehicle.name}, ${city} to ${ret}, ${$('pickupDate').value} to ${$('returnDate').value}. Estimated total KES ${total}; 20% deposit KES ${deposit}.`);
    const doneText=$('rDoneBox').querySelector('p'); if(doneText&&needsSupplierCheck)doneText.textContent='Booking request saved. VNX will confirm the supplier vehicle and final rate before any deposit is due.';
    $('rRef').textContent=ref; $('rWaLink').href='https://wa.me/254794519404?text='+text; $('rDoneBox').classList.remove('hidden'); $('rSubmitBtn').classList.add('hidden');
  };

  window.unlockAdmin = async function () {
    if (!clientReady()) return;
    const email=$('adminEmailInput').value.trim().toLowerCase(), password=$('adminPassInput').value;
    const {error}=await client.auth.signInWithPassword({email,password});
    if (error) return msg('adminLoginMsg','Unable to sign in. Check your staff credentials.',true);
    if (!await isStaff()) { await client.auth.signOut(); return msg('adminLoginMsg','This account does not have VNX staff access.',true); }
    adminUnlocked=true; renderAdminView();
  };
  window.renderAdminView = async function () {
    const ok=!!(await userNow()) && await isStaff(); adminUnlocked=ok;
    $('adminGate').classList.toggle('hidden',ok); $('adminDashboard').classList.toggle('hidden',!ok);
    if (!ok) return;
    const tab=$('admTabSupabase'),pane=$('admPaneSupabase'); if(tab)tab.classList.add('hidden'); if(pane)pane.classList.add('hidden');
    await renderAdminBookings(); await renderAdminClientsAndCriteria(); await renderAdminFleet();
  };
  window.switchAdminTab = function (tab) {
    ['bookings','clients','fleet','instagram','supabase'].forEach(t=>{
      const pane=$('admPane'+t[0].toUpperCase()+t.slice(1)), button=$('admTab'+t[0].toUpperCase()+t.slice(1));
      if(pane)pane.classList.toggle('hidden',t!==tab); if(button)button.className=t===tab?'px-4 py-2 rounded-xl text-xs font-bold bg-gold-500 text-black':'px-4 py-2 rounded-xl text-xs font-bold bg-obsidian-900 border border-white/15 text-platinum-300';
    });
    if(tab==='fleet')renderAdminFleet();
    if(tab==='instagram')renderInstagramStudio();
  };
  const instagramState = { vehicleId: '', image: null, imageUrl: '' };
  const instagramFeatureList = v => {
    const c=v.capabilities||{}, d=v.details||{};
    return [c.drivetrain,c.engine,c.transmission,c.seats,c.terrain,c.extras,d.bestFor]
      .map(x=>String(x||'').trim()).filter(x=>x&&!/^to be confirmed$/i.test(x)&&!/^vehicle details available on request$/i.test(x));
  };
  const instagramLink = v => {
    const url=new URL('/',location.origin);
    url.searchParams.set('vehicle',v.id);
    url.searchParams.set('utm_source','instagram');
    url.searchParams.set('utm_medium','story');
    url.searchParams.set('utm_campaign',`vnx-${String(v.id).toLowerCase().replace(/[^a-z0-9-]/g,'-')}`);
    return url.toString();
  };
  const drawInstagramArtwork = v => {
    const canvas=$('igArtworkCanvas'); if(!canvas)return;
    const story=$('igFormatSelect')?.value==='story', width=1080, height=story?1920:1350;
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d'), features=instagramFeatureList(v).slice(0,3);
    const bg=ctx.createLinearGradient(0,0,width,height);bg.addColorStop(0,'#171717');bg.addColorStop(1,'#050505');ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);
    const photo=instagramState.image;
    const photoHeight=Math.round(height*(story?.48:.44)), margin=72;
    if(photo){
      const scale=Math.max(width/photo.width,photoHeight/photo.height), iw=photo.width*scale, ih=photo.height*scale;
      ctx.save();ctx.beginPath();ctx.rect(0,0,width,photoHeight);ctx.clip();ctx.drawImage(photo,(width-iw)/2,(photoHeight-ih)/2,iw,ih);ctx.restore();
      const shade=ctx.createLinearGradient(0,photoHeight*.55,0,photoHeight);shade.addColorStop(0,'rgba(0,0,0,0)');shade.addColorStop(1,'rgba(0,0,0,.5)');ctx.fillStyle=shade;ctx.fillRect(0,0,width,photoHeight);
    } else {
      ctx.fillStyle='#242424';ctx.fillRect(0,0,width,photoHeight);
      ctx.strokeStyle='rgba(209,173,98,.42)';ctx.lineWidth=3;ctx.strokeRect(margin,margin,width-margin*2,photoHeight-margin*2);
      ctx.fillStyle='#d1ad62';ctx.font='700 27px Arial';ctx.textAlign='center';ctx.fillText('ADD A VEHICLE PHOTO IN MANAGE FLEET',width/2,photoHeight/2);ctx.textAlign='left';
    }

    const brandY=photoHeight+58, footerLineY=height-145, footerTextY=height-78;
    ctx.fillStyle='#d1ad62';ctx.font='700 30px Arial';ctx.fillText('VNX  /  DRIVE & CONCIERGE',margin,brandY);
    let cursor=brandY+58;
    ctx.fillStyle='#ffffff';ctx.font=`700 ${story?66:60}px Arial`;
    const titleLines=canvasTextLines(ctx,v.name||'VNX Fleet',width-margin*2,2);
    const titleLineHeight=story?74:66;titleLines.forEach((line,i)=>ctx.fillText(line,margin,cursor+i*titleLineHeight));
    cursor+=titleLines.length*titleLineHeight+14;
    ctx.fillStyle='#c9c9c9';ctx.font=`600 ${story?30:27}px Arial`;
    ctx.fillText(fitCanvasText(ctx,v.category_label||v.filter_category||'Available vehicle',width-margin*2),margin,cursor);cursor+=story?60:52;
    ctx.fillStyle='#d1ad62';ctx.font=`700 ${story?40:36}px Arial`;
    ctx.fillText(v.daily_rate?`From KES ${Number(v.daily_rate).toLocaleString()} / day`:'Ask us for today’s rate',margin,cursor);cursor+=story?76:66;

    const featureSpace=Math.max(0,footerLineY-cursor-20), rowStep=features.length?Math.min(story?62:48,featureSpace/features.length):0;
    const featureFont=story?29:26;
    features.forEach((feature,i)=>{
      const y=cursor+i*rowStep;ctx.fillStyle='#d1ad62';ctx.beginPath();ctx.arc(margin+7,y-9,6,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#f4f4f4';ctx.font=`600 ${featureFont}px Arial`;ctx.fillText(fitCanvasText(ctx,feature,width-margin*2-32),margin+30,y);
    });
    ctx.fillStyle='#d1ad62';ctx.fillRect(margin,footerLineY,width-margin*2,2);
    ctx.fillStyle='#ffffff';ctx.font=`700 ${story?29:25}px Arial`;ctx.fillText(story?'TAP THE LINK  ·  VNX VEHICLE DETAILS':'VIEW THIS VEHICLE  ·  VNX DRIVE & CONCIERGE',margin,footerTextY);
  };
  const canvasTextLines=(ctx,text,maxWidth,maxLines)=>{
    const lines=[];let line='';
    for(const word of String(text).split(/\s+/)){
      const next=line?`${line} ${word}`:word;
      if(ctx.measureText(next).width>maxWidth&&line){lines.push(line);line=word;}else line=next;
    }
    if(line)lines.push(line);
    if(lines.length>maxLines){
      const last=lines[maxLines-1];let clipped=last;
      while(clipped&&ctx.measureText(`${clipped}…`).width>maxWidth)clipped=clipped.slice(0,-1);
      lines.length=maxLines;lines[maxLines-1]=`${clipped.trimEnd()}…`;
    }
    return lines;
  };
  const fitCanvasText=(ctx,text,maxWidth)=>{
    let value=String(text),fontSize=Number(ctx.font.match(/(\d+(?:\.\d+)?)px/)?.[1])||28;
    while(value&&ctx.measureText(value).width>maxWidth&&fontSize>20){fontSize--;ctx.font=ctx.font.replace(/\d+(?:\.\d+)?px/,`${fontSize}px`);}
    if(ctx.measureText(value).width>maxWidth){while(value&&ctx.measureText(`${value}…`).width>maxWidth)value=value.slice(0,-1);value=`${value.trimEnd()}…`;}
    return value;
  };
  window.renderInstagramStudio = async function (requestedId) {
    if(!await isStaff()){if($('igStudioNotice'))$('igStudioNotice').textContent='Sign in with a VNX staff account to use this tool.';return;}
    const select=$('igVehicleSelect'); if(!select)return;
    const listed=(typeof vehicles!=='undefined'?vehicles:[]).filter(v=>v.availability!=='unavailable');
    const wanted=String(requestedId||select.value||instagramState.vehicleId||listed[0]?.id||'');
    select.innerHTML=listed.map(v=>`<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')||'<option value="">No listed vehicles</option>';
    const v=listed.find(x=>x.id===wanted)||listed[0];
    if(!v){$('igVehicleSummary').textContent='Add and list a vehicle in Manage Fleet to create a post.';return;}
    select.value=v.id;instagramState.vehicleId=v.id;
    const features=instagramFeatureList(v).slice(0,3), link=instagramLink(v);
    $('igVehicleSummary').innerHTML=`<strong class="text-white">${esc(v.name)}</strong><br>${esc(v.category_label||v.filter_category||'Vehicle')} · ${Number(v.passengers)||'—'} passengers · ${v.daily_rate?`KES ${Number(v.daily_rate).toLocaleString()}/day`:'Rate on request'}<br>${features.length?features.map(esc).join(' · '):'Add confirmed features in Manage Fleet for a feature-led post.'}`;
    $('igStoryLink').value=link;$('igOpenVehicle').href=link;
    $('igStoryText').value=`${v.name} is ready for your next trip. ${features.slice(0,2).join(' · ')}. Tap the link to view this vehicle on VNX.`;
    $('igCaption').value=`Meet the ${v.name}. ${features.length?features.join(' • '):'Message VNX for vehicle details and availability.'}\n\n${v.daily_rate?`From KES ${Number(v.daily_rate).toLocaleString()} per day. `:''}Explore this vehicle through the link in our Story.\n\n#VNXDrive #KenyaRoadTrips #CarHireKenya`;
    instagramState.imageUrl=v.image_url||'';instagramState.image=null;
    const notice=$('igStudioNotice');if(notice)notice.textContent=instagramState.imageUrl?'Preparing artwork preview…':'Add a vehicle photo in Manage Fleet for the artwork.';
    if(instagramState.imageUrl){const image=new Image();image.crossOrigin='anonymous';image.onload=()=>{if(instagramState.vehicleId!==v.id)return;instagramState.image=image;if(notice)notice.textContent='Preview ready. Download the PNG, then add the Story link sticker in Instagram.';drawInstagramArtwork(v);};image.onerror=()=>{if(notice)notice.textContent='The photo could not be loaded for the PNG preview. Check the vehicle image URL.';drawInstagramArtwork(v);};image.src=instagramState.imageUrl;}
    else drawInstagramArtwork(v);
  };
  const requireInstagramStaff=async()=>{if(await isStaff())return true;alert('Sign in with a VNX staff account to use this tool.');return false;};
  window.copyInstagramLink=async function(){if(!await requireInstagramStaff())return;await navigator.clipboard.writeText($('igStoryLink').value);$('igStudioNotice').textContent='Story link copied. Add it with Instagram’s Link sticker.';};
  window.copyInstagramCaption=async function(){if(!await requireInstagramStaff())return;await navigator.clipboard.writeText($('igCaption').value);$('igStudioNotice').textContent='Feed caption copied.';};
  window.downloadInstagramArtwork=async function(){if(!await requireInstagramStaff())return;const a=document.createElement('a'),name=String(vehicles.find(v=>v.id===instagramState.vehicleId)?.name||'vnx-vehicle').toLowerCase().replace(/[^a-z0-9]+/g,'-');a.download=`${name}-${$('igFormatSelect').value}.png`;a.href=$('igArtworkCanvas').toDataURL('image/png');a.click();};
  const fleetNotice=(s,bad=false)=>{const e=$('fleetAdminNotice');if(e){e.textContent=s;e.className=`text-xs mt-3 ${bad?'text-red-300':'text-platinum-300'}`;}};
  const fleetImageUrl = path => path ? client.storage.from('vnx-fleet-images').getPublicUrl(path).data?.publicUrl : null;
  const normalizeVehicle = v => {
    const capabilities=v.capabilities||{}, details=v.details||{};
    const terrainLabel=v.terrain_type==='4x4_safari'?'4x4 & safari':v.terrain_type==='awd_gravel'?'AWD & gravel':'City & highway';
    return {...v,
      id:String(v.id||v.vehicle_id||''),name:v.name||'Vehicle',category_label:v.category_label||v.filter_category||'Vehicle',
      filter_category:v.filter_category||'Other',cities:Array.isArray(v.cities)&&v.cities.length?v.cities:['Nairobi'],
      passengers:Math.max(1,Number(v.passengers)||4),daily_rate:Math.max(0,Number(v.daily_rate)||0),chauffeur_extra:Math.max(0,Number(v.chauffeur_extra)||0),
      terrain_type:v.terrain_type||'city_highway',availability:v.availability||'fleet',image_url:v.image_url||'',badge:v.badge||'Available for booking',
      capabilities:{...capabilities,drivetrain:capabilities.drivetrain||'To be confirmed',clearance:capabilities.clearance||'To be confirmed',terrain:capabilities.terrain||terrainLabel,engine:capabilities.engine||'To be confirmed',transmission:capabilities.transmission||'To be confirmed',seats:capabilities.seats||`${Math.max(1,Number(v.passengers)||4)} passengers`,luggage:capabilities.luggage||'To be confirmed',extras:capabilities.extras||'To be confirmed',tarmacScore:capabilities.tarmacScore===''||capabilities.tarmacScore==null?null:Number(capabilities.tarmacScore),gravelScore:capabilities.gravelScore===''||capabilities.gravelScore==null?null:Number(capabilities.gravelScore),safariScore:capabilities.safariScore===''||capabilities.safariScore==null?null:Number(capabilities.safariScore)},
      details:{...details,mileage:details.mileage||'To be confirmed',fuelPolicy:details.fuelPolicy||'To be confirmed',insurance:details.insurance||'To be confirmed',requirements:details.requirements||'To be confirmed',bestFor:details.bestFor||'Vehicle details available on request'}
    };
  };
  const applyFleetRows = rows => {
    fleetRows=rows||[]; const byId=new Map(fleetRows.map(r=>[r.vehicle_id,r]));
    const merged=baseFleet.filter(v=>!byId.has(v.id)||(byId.get(v.id).is_active&&byId.get(v.id).availability!=='unavailable')).map(v=>{
      const r=byId.get(v.id); return r?{...v,...(r.spec||{}),id:r.vehicle_id,image_url:r.image_path?fleetImageUrl(r.image_path):(r.spec?.image_url||v.image_url),availability:r.availability||r.spec?.availability||v.availability}:v;
    });
    for(const r of fleetRows)if(!baseFleet.some(v=>v.id===r.vehicle_id)&&r.is_active&&r.availability!=='unavailable')merged.push({...r.spec,id:r.vehicle_id,image_url:r.image_path?fleetImageUrl(r.image_path):r.spec?.image_url,availability:r.availability||'fleet'});
    vehicles.splice(0,vehicles.length,...merged.map(normalizeVehicle)); if(typeof window.renderCatTabs==='function')window.renderCatTabs(); if(typeof window.renderFleet==='function')window.renderFleet();
    if($('admPaneInstagram')&&!$('admPaneInstagram').classList.contains('hidden'))window.renderInstagramStudio();
    openVehicleFromQuery();
  };
  window.loadFleetCatalog = async function(){
    if(!client)return; const {data,error}=await client.from('fleet_vehicles').select('vehicle_id,spec,is_active,image_path,availability');
    if(!error)applyFleetRows(data||[]);
  };
  window.resetFleetVehicleForm=function(){const f=$('fleetVehicleForm');if(f)f.reset();$('fleetEditId').value='';$('fleetPassengers').value='4';$('fleetCities').value='Nairobi, Mombasa';fleetNotice('');};
  window.editFleetVehicle=function(id){const r=fleetRows.find(x=>x.vehicle_id===id),v=r?{...r.spec,id,...r.spec}:baseFleet.find(x=>x.id===id);if(!v)return;
    const c=v.capabilities||{},d=v.details||{};$('fleetEditId').value=id;$('fleetName').value=v.name||'';$('fleetCategoryLabel').value=v.category_label||v.filter_category||'';$('fleetCategory').value=v.filter_category||'Economy';$('fleetBody').value=v.body_type||'sedan';$('fleetPassengers').value=v.passengers||4;$('fleetRate').value=v.daily_rate||0;$('fleetChauffeur').value=v.chauffeur_extra||0;$('fleetTerrain').value=v.terrain_type||'city_highway';$('fleetAvailability').value=v.availability||'fleet';$('fleetCities').value=(v.cities||[]).join(', ');$('fleetImageUrl').value=v.image_url||'';$('fleetBadge').value=v.badge||'';$('fleetDrivetrain').value=c.drivetrain||'';$('fleetClearance').value=c.clearance||'';$('fleetTerrainLabel').value=c.terrain||'';$('fleetEngine').value=c.engine||'';$('fleetTransmission').value=c.transmission||'';$('fleetSeats').value=c.seats||'';$('fleetLuggage').value=c.luggage||'';$('fleetExtras').value=c.extras||'';$('fleetTarmacScore').value=c.tarmacScore??'';$('fleetGravelScore').value=c.gravelScore??'';$('fleetSafariScore').value=c.safariScore??'';$('fleetMileage').value=d.mileage||'';$('fleetFuelPolicy').value=d.fuelPolicy||'';$('fleetInsurance').value=d.insurance||'';$('fleetRequirements').value=d.requirements||'';$('fleetNotes').value=d.bestFor||'';$('fleetVehicleForm').scrollIntoView({behavior:'smooth',block:'center'});
  };
  window.setFleetActive=async function(id,active){if(!await isStaff())return;const r=fleetRows.find(x=>x.vehicle_id===id);
    const result=r?await client.from('fleet_vehicles').update({is_active:active,updated_at:new Date().toISOString()}).eq('vehicle_id',id):await client.from('fleet_vehicles').insert({vehicle_id:id,spec:baseFleet.find(v=>v.id===id),is_active:active,availability:baseFleet.find(v=>v.id===id)?.availability||'fleet'});
    if(result.error){fleetNotice('Could not update this vehicle. Check your connection and staff access.',true);return;}fleetNotice(active?'Vehicle restored to public fleet.':'Vehicle archived. Existing booking history remains available.');await loadFleetCatalog();await renderAdminFleet();
  };
  window.renderAdminFleet=async function(){if(!client||!await isStaff())return;const host=$('adminFleetList');if(!host)return;
    const {data,error}=await client.from('fleet_vehicles').select('vehicle_id,spec,is_active,image_path,availability').order('updated_at',{ascending:false});
    if(error){host.innerHTML='<div class="text-sm text-amber-300">Fleet manager needs its database setup. Run migration 009 from the supplied package in Supabase, then reload.</div>';return;}
    applyFleetRows(data||[]);const all=new Map((data||[]).map(r=>[r.vehicle_id,r]));
    const entries=baseFleet.map(v=>({id:v.id,name:v.name,active:all.has(v.id)?all.get(v.id).is_active:true,availability:v.availability,image:all.get(v.id)?.image_path?fleetImageUrl(all.get(v.id).image_path):v.image_url,custom:all.has(v.id)}));
    (data||[]).filter(r=>!baseFleet.some(v=>v.id===r.vehicle_id)).forEach(r=>entries.push({id:r.vehicle_id,name:r.spec?.name||r.vehicle_id,active:r.is_active,availability:r.availability,image:r.image_path?fleetImageUrl(r.image_path):r.spec?.image_url,custom:true}));
    host.innerHTML=entries.map(v=>{
      const action=v.active?`<button onclick="setFleetActive('${esc(v.id)}',false)" class="text-xs px-3 py-1.5 border border-red-400/40 text-red-300 rounded-lg">Remove from fleet</button>`:`<button onclick="setFleetActive('${esc(v.id)}',true)" class="text-xs px-3 py-1.5 border border-emerald-400/40 text-emerald-300 rounded-lg">Restore</button>`;
      return `<article class="bg-obsidian-900 border border-white/10 rounded-2xl p-4 flex gap-4"><img src="${esc(v.image||'')}" alt="" class="w-24 h-20 object-cover rounded-lg bg-black"><div class="min-w-0 flex-1"><h4 class="text-white font-bold">${esc(v.name)}</h4><p class="text-xs text-platinum-400">${v.active?'Listed':'Archived'} • ${esc(v.availability||'available')}${v.custom?' • edited in dashboard':''}</p><div class="flex flex-wrap gap-2 mt-3"><button onclick="editFleetVehicle('${esc(v.id)}')" class="text-xs px-3 py-1.5 border border-gold-500/40 text-gold-300 rounded-lg">Edit</button>${action}</div></div></article>`;
    }).join('')||'<p class="text-sm text-platinum-400">No vehicles yet.</p>';
  };
  window.saveFleetVehicle=async function(event){event.preventDefault();if(!await isStaff())return;const id=$('fleetEditId').value||('vnx-'+crypto.randomUUID().replaceAll('-','').slice(0,12));const previous=fleetRows.find(r=>r.vehicle_id===id);const file=$('fleetImage').files?.[0];
    if(file&&(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)){fleetNotice('Choose a JPG, PNG or WebP image under 5 MB.',true);return;}
    const name=$('fleetName').value.trim(), cities=$('fleetCities').value.split(',').map(x=>x.trim()).filter(Boolean);if(!cities.length){fleetNotice('Enter at least one service city.',true);return;}
    let imagePath=previous?.image_path||null; if(file){const ext=file.type==='image/jpeg'?'jpg':file.type==='image/png'?'png':'webp',path=`${id}/${crypto.randomUUID()}.${ext}`;const up=await client.storage.from('vnx-fleet-images').upload(path,file,{contentType:file.type,upsert:false});if(up.error){fleetNotice('Photo upload failed. The existing vehicle photo was kept.',true);return;}imagePath=path;}
    const prevSpec=previous?.spec||baseFleet.find(v=>v.id===id)||{},prevCaps=prevSpec.capabilities||{},prevDetails=prevSpec.details||{},terrainType=$('fleetTerrain').value,terrainLabel=terrainType==='4x4_safari'?'4x4 & safari':terrainType==='awd_gravel'?'AWD & gravel':'City & highway',passengers=Number($('fleetPassengers').value),field=(id,fallback='')=>$(id).value.trim()||fallback,score=id=>$(id).value===''?null:Math.min(100,Math.max(0,Number($(id).value)||0));const spec={...prevSpec,id,name,category_label:$('fleetCategoryLabel').value.trim(),filter_category:$('fleetCategory').value,body_type:$('fleetBody').value,passengers,daily_rate:Number($('fleetRate').value),chauffeur_extra:Number($('fleetChauffeur').value),terrain_type:terrainType,cities,availability:$('fleetAvailability').value,image_url:$('fleetImageUrl').value.trim()||prevSpec.image_url||'',badge:field('fleetBadge',`${passengers} passengers`),capabilities:{...prevCaps,drivetrain:field('fleetDrivetrain',prevCaps.drivetrain|| (terrainType==='4x4_safari'?'4x4':'2WD')),clearance:field('fleetClearance',prevCaps.clearance||'To be confirmed'),terrain:field('fleetTerrainLabel',prevCaps.terrain||terrainLabel),engine:field('fleetEngine',prevCaps.engine||'To be confirmed'),transmission:field('fleetTransmission',prevCaps.transmission||'To be confirmed'),seats:field('fleetSeats',`${passengers} passengers (excluding driver)`),luggage:field('fleetLuggage',prevCaps.luggage||'To be confirmed'),extras:field('fleetExtras',prevCaps.extras||'To be confirmed'),tarmacScore:score('fleetTarmacScore'),gravelScore:score('fleetGravelScore'),safariScore:score('fleetSafariScore')},details:{...prevDetails,mileage:field('fleetMileage',prevDetails.mileage||'To be confirmed'),fuelPolicy:field('fleetFuelPolicy',prevDetails.fuelPolicy||'To be confirmed'),insurance:field('fleetInsurance',prevDetails.insurance||'To be confirmed'),requirements:field('fleetRequirements',prevDetails.requirements||'To be confirmed'),bestFor:field('fleetNotes',prevDetails.bestFor||'Vehicle details available on request')}};
    const {error}=await client.from('fleet_vehicles').upsert({vehicle_id:id,spec,is_active:true,image_path:imagePath,availability:spec.availability,updated_at:new Date().toISOString()},{onConflict:'vehicle_id'});
    if(error){if(file&&imagePath&&imagePath!==previous?.image_path)await client.storage.from('vnx-fleet-images').remove([imagePath]);fleetNotice('Could not save vehicle details. Any newly uploaded photo was cleaned up; please retry.',true);return;}
    if(previous?.image_path&&file&&previous.image_path!==imagePath)await client.storage.from('vnx-fleet-images').remove([previous.image_path]);fleetNotice('Vehicle saved and public fleet refreshed.');window.resetFleetVehicleForm();await loadFleetCatalog();await renderAdminFleet();
  };
  window.renderAdminBookings = async function () {
    const {data,error}=await client.from('bookings').select('id,booking_ref,vehicle_name,pickup_city,pickup_date,return_date,deposit_kes,deposit_paid,status,customer_id,notes').order('created_at',{ascending:false});
    if(error){$('adminBookingsList').textContent='Bookings could not be loaded.';return;}
    const ids=[...new Set((data||[]).map(b=>b.customer_id))], profiles={};
    if(ids.length){const p=await client.from('profiles').select('id,full_name,phone').in('id',ids);(p.data||[]).forEach(x=>profiles[x.id]=x);}
    $('adminBookingsList').innerHTML=(data||[]).map(b=>{const p=profiles[b.customer_id]||{};const link=`${location.origin}/new-customer?booking=${encodeURIComponent(b.id)}`;const supplierCheck=String(b.notes||'').includes('[ON-DEMAND]');return `<div class="bg-obsidian-900 border border-white/10 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"><div class="space-y-1 text-xs sm:text-sm"><div><strong class="text-white text-base">${esc(p.full_name||'Client')}</strong> <span class="text-gold-400 font-bold">${esc(b.booking_ref)}</span> <span class="text-xs text-platinum-300">${esc(b.status.replaceAll('_',' '))}</span>${supplierCheck?'<span class="ml-2 text-amber-300">Supplier availability &amp; final rate must be confirmed</span>':''}</div><div class="text-platinum-400">${esc(b.vehicle_name)} • ${esc(b.pickup_city)} • ${esc(b.pickup_date)} → ${esc(b.return_date)} • Deposit: <strong class="text-white">${kes(b.deposit_kes)}</strong></div><div class="text-xs text-platinum-400">${esc(p.phone||'')}</div>${b.deposit_paid?`<div class="pt-1 text-xs text-gold-300 break-all">Customer onboarding link: <code>${esc(link)}</code></div>`:''}</div><div class="flex flex-wrap gap-2">${b.deposit_paid?`<button onclick="copyText('${esc(link)}')" class="px-3.5 py-2 rounded-xl border border-gold-500/40 text-gold-400 font-bold text-xs">Copy Link</button>`:`<button onclick="generateOnboardingLink('${b.id}')" class="px-4 py-2 rounded-xl bg-gradient-to-r from-gold-600 to-gold-500 text-black font-bold text-xs">${supplierCheck?'Confirm Vehicle & Deposit':'Confirm Deposit & Create Onboarding Link'}</button>`}${['onboarding_submitted','contract_signed'].includes(b.status)?`<button onclick="inspectClientDocs('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-white text-black font-bold text-xs">View Docs &amp; Contract</button>`:''}</div></div>`;}).join('')||'<div class="text-platinum-400 text-sm">No bookings yet.</div>';
  };
  window.generateOnboardingLink = async function (id) {
    if (!await isStaff()) return alert('Staff access required.');
    const {error}=await client.from('bookings').update({deposit_paid:true,status:'deposit_paid'}).eq('id',id);
    if(error){alert('Could not confirm deposit.');return;} await renderAdminBookings();
  };
  window.renderAdminClientsAndCriteria = async function () {
    if(!await isStaff())return;
    const [p,c,r]=await Promise.all([client.from('profiles').select('id,full_name,phone').order('created_at',{ascending:false}),client.from('rental_criteria').select('id,name').order('name'),client.from('client_ratings').select('id,customer_id,criterion,score,note').order('created_at',{ascending:false})]);
    criteriaList=c.data?.length?c.data:[{id:'default-punctuality',name:'Punctuality'},{id:'default-care',name:'Vehicle Care & Cleanliness'},{id:'default-payment',name:'Payment Reliability'},{id:'default-conduct',name:'Communication & Conduct'},{id:'default-compliance',name:'Traffic, Fuel & Mileage Compliance'}];
    $('criteriaPills').innerHTML=criteriaList.map(x=>`<span class="inline-flex items-center gap-2 bg-black border border-white/15 rounded-full px-3 py-1 text-xs text-platinum-200">${esc(x.name)}${!x.id.startsWith('default-')?`<button onclick="removeCriterion('${x.id}')" class="text-red-400 font-bold" aria-label="Remove ${esc(x.name)}">×</button>`:''}</span>`).join('');
    const ratings=r.data||[];
    $('adminClientsList').innerHTML=(p.data||[]).map(user=>{const rs=ratings.filter(x=>x.customer_id===user.id),avg=rs.length?(rs.reduce((a,x)=>a+x.score,0)/rs.length).toFixed(1)+' ★':'Unrated';return `<div class="bg-obsidian-900 border border-white/10 rounded-2xl p-5 space-y-3"><div class="flex items-start justify-between"><div><h4 class="font-bold text-white">${esc(user.full_name)}</h4><div class="text-xs text-platinum-400">${esc(user.phone)}</div></div><div class="text-gold-400 font-bold">${avg}</div></div><div class="space-y-1">${rs.map(x=>`<div class="flex items-center justify-between bg-black rounded-lg px-3 py-2 text-xs"><span><strong class="text-gold-300">${x.score}★</strong> ${esc(x.criterion)} ${x.note?`• ${esc(x.note)}`:''}</span><button onclick="removeClientRating('${x.customer_id}','${x.id}')" class="text-red-400 font-bold">Remove</button></div>`).join('')||'<div class="text-xs text-platinum-400">No ratings yet.</div>'}</div><button onclick="openRateClientModal('${user.id}')" class="w-full py-2 rounded-xl border border-gold-500/40 text-gold-400 font-bold text-xs">+ Add Client Rating</button></div>`;}).join('')||'<div class="text-xs text-platinum-400">No client accounts yet.</div>';
  };
  window.addNewCriterion = async function(event){event.preventDefault();const name=$('newCritInput').value.trim();if(!name||!await isStaff())return;const {error}=await client.from('rental_criteria').insert({name});if(error){alert('That criterion could not be added.');return;}$('newCritInput').value='';await renderAdminClientsAndCriteria();};
  window.removeCriterion = async function(id){if(!await isStaff()||id.startsWith('default-'))return;await client.from('rental_criteria').delete().eq('id',id);await renderAdminClientsAndCriteria();};
  window.openRateClientModal = async function(id){activeRateClientId=id;const {data}=await client.from('rental_criteria').select('name').order('name');const list=data?.length?data:criteriaList.filter(x=>x.id.startsWith('default-'));$('rcCriterionSelect').innerHTML=list.map(x=>`<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('');await renderRateModalHistory();const m=$('rateClientModal');m.classList.remove('hidden');m.classList.add('flex');};
  window.renderRateModalHistory = async function(){const {data}=await client.from('client_ratings').select('id,criterion,score,note').eq('customer_id',activeRateClientId).order('created_at',{ascending:false});$('rcTitle').textContent='Client ratings';$('rcHistoryList').innerHTML=(data||[]).map(x=>`<div class="flex items-center justify-between bg-black rounded-lg p-2.5 text-xs"><span><strong class="text-gold-400">${x.score}★</strong> • ${esc(x.criterion)} ${x.note?`<div class="text-platinum-400">${esc(x.note)}</div>`:''}</span><button onclick="removeClientRating('${activeRateClientId}','${x.id}',true)" class="text-red-300 font-bold">Remove</button></div>`).join('')||'<div class="text-xs text-platinum-400">No ratings recorded.</div>';};
  window.addClientRating = async function(event){event.preventDefault();const user=await userNow();if(!user||!await isStaff())return;const {error}=await client.from('client_ratings').insert({customer_id:activeRateClientId,criterion:$('rcCriterionSelect').value,score:Number($('rcScoreSelect').value),note:$('rcNoteInput').value.trim()||null,created_by:user.id});if(error){alert('Rating could not be saved.');return;}$('rcNoteInput').value='';await renderRateModalHistory();await renderAdminClientsAndCriteria();};
  window.removeClientRating = async function(customerId,ratingId,fromModal=false){if(!await isStaff())return;await client.from('client_ratings').delete().eq('id',ratingId).eq('customer_id',customerId);if(fromModal)await renderRateModalHistory();await renderAdminClientsAndCriteria();};
  window.saveSupabaseConfig = () => { const s=$('sbStatus'); if(s)s.textContent='This deployment is connected to its configured Supabase project. Credentials cannot be changed from the browser.'; };
  window.copyText = async text => { try { await navigator.clipboard.writeText(text); alert('Onboarding link copied. The customer must sign in to continue.'); } catch { prompt('Copy this onboarding link:',text); } };

  window.readFileAsDataUrl = function (input,key) {
    const file=input.files?.[0]; if(!file)return;
    const allowed=['image/jpeg','image/png','application/pdf'];
    if(!allowed.includes(file.type)||file.size>10*1024*1024){input.value='';delete uploadedDocs[key];alert('Use a JPG, PNG, or PDF under 10 MB.');return;}
    const normalized=key==='docIdFront'?'id_front':key==='docIdBack'?'id_back':/docDl|license/i.test(key)?'license':/selfie/i.test(key)?'selfie':key;
    if(normalized==='selfie'&&!file.type.startsWith('image/')){input.value='';alert('The live selfie must be an image.');return;}
    uploadedDocs[normalized]=file;
  };
  window.renderNewCustomerView = async function () {
    const invalid=$('onbInvalid'), box=$('onbValidContainer'), u=await userNow();
    const bookingId=new URLSearchParams(location.search).get('booking');
    if(!u||!bookingId){invalid.classList.remove('hidden');box.classList.add('hidden');return;}
    const {data:b,error}=await client.from('bookings').select('*').eq('id',bookingId).maybeSingle();
    if(error||!b||!b.deposit_paid){invalid.classList.remove('hidden');box.classList.add('hidden');return;}
    activeOnboardingBooking=b; invalid.classList.add('hidden'); box.classList.remove('hidden');
    $('onbBookingBanner').textContent=`${b.vehicle_name} • ${b.pickup_city} • ${b.pickup_date} to ${b.return_date} • Ref ${b.booking_ref} • Deposit confirmed`;
    $('onbFullName').value=currentClientSession?.full_name||'';
    $('contractTermsText').textContent=`VNX DRIVE & CONCIERGE RENTAL AGREEMENT — REF ${b.booking_ref}. Vehicle: ${b.vehicle_name}. Dates: ${b.pickup_date} to ${b.return_date} (${b.total_days} days). Estimated total: KES ${Number(b.total_kes).toLocaleString()}. The renter confirms submitted ID and driving licence are genuine. Full-to-Full fuel policy. Renter is responsible for traffic compliance and authorized use. 24/7 Dispatch: +254 794 519 404.`;
    const {data:existing}=await client.from('onboarding_submissions').select('id').eq('booking_id',b.id).maybeSingle();
    if(existing){$('onbForm').classList.add('hidden');$('onbCompleteBox').classList.remove('hidden');return;}
    $('onbForm').classList.remove('hidden');$('onbCompleteBox').classList.add('hidden');initSigPad();
  };
  window.submitOnboarding = async function (event) {
    event.preventDefault(); if(!clientReady())return;
    const u=await userNow(), b=activeOnboardingBooking;
    if(!u||!b||!sigHasInk)return alert('Sign in to the account that owns this booking and draw your signature.');
    const idFront=uploadedDocs.id_front,idBack=uploadedDocs.id_back,dlFile=uploadedDocs.license,selfie=uploadedDocs.selfie;
    if(![idFront,idBack,dlFile,selfie].every(file=>file instanceof File))return alert('Upload the ID/passport front and back, driving licence, and live selfie.');
    const sigBlob=await new Promise(resolve=>$('sigCanvas').toBlob(resolve,'image/png'));
    const upload=async(file,label)=>{const path=`${u.id}/${b.id}/${label}-${crypto.randomUUID()}.${file.type==='application/pdf'?'pdf':file.type==='image/png'?'png':'jpg'}`;const {error}=await client.storage.from('vnx-private-documents').upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;return path;};
    try {
      const [idFrontPath,idBackPath,dlPath,selfiePath,sigPath]=await Promise.all([upload(idFront,'identity-front'),upload(idBack,'identity-back'),upload(dlFile,'license'),upload(selfie,'selfie'),upload(new File([sigBlob],`signature-${b.id}.png`,{type:'image/png'}),'signature')]);
      const {error}=await client.from('onboarding_submissions').insert({booking_id:b.id,customer_id:u.id,full_name:$('onbFullName').value.trim(),id_number:$('onbIdNumber').value.trim(),dl_number:$('onbDlNumber').value.trim(),dl_expiry:$('onbDlExpiry').value,address:$('onbAddress').value.trim(),kin_name:$('onbKinName').value.trim(),kin_phone:$('onbKinPhone').value.trim(),id_document_path:idFrontPath,id_document_front_path:idFrontPath,id_document_back_path:idBackPath,license_document_path:dlPath,selfie_path:selfiePath,signature_path:sigPath,signed_at:new Date().toISOString()});
      if(error)throw error;
      await client.from('bookings').update({status:'contract_signed'}).eq('id',b.id);
      $('onbForm').classList.add('hidden');$('onbCompleteBox').classList.remove('hidden');
      Object.keys(uploadedDocs).forEach(k=>delete uploadedDocs[k]);
    } catch(e){console.error('VNX secure onboarding submission failed');alert('We could not securely submit these documents. Please try again or contact VNX.');}
  };
  window.inspectClientDocs = async function (id) {
    if(!await isStaff())return;
    const {data:b}=await client.from('bookings').select('id,booking_ref,customer_id,vehicle_name').eq('id',id).maybeSingle();
    if(!b)return;
    const {data:d}=await client.from('onboarding_submissions').select('*').eq('booking_id',id).maybeSingle();
    if(!d)return alert('No signed onboarding submission is available yet.');
    const paths=[d.id_document_front_path||d.id_document_path,d.id_document_back_path,d.license_document_path,d.selfie_path,d.signature_path], urls=[];
    for(const path of paths){const {data}=await client.storage.from('vnx-private-documents').createSignedUrl(path,120);urls.push(data?.signedUrl||'');}
    $('idTitle').textContent=`Signed contract • ${b.booking_ref}`;
    $('idBody').innerHTML=`<div class="bg-black border border-white/10 rounded-xl p-4 text-platinum-200">Name: ${esc(d.full_name)} • ID: ${esc(d.id_number)} • DL: ${esc(d.dl_number)} • Expiry: ${esc(d.dl_expiry)}<br>Address: ${esc(d.address)}<br>Next of kin: ${esc(d.kin_name)} (${esc(d.kin_phone)})</div><div class="grid grid-cols-2 gap-3">${['ID / Passport (Front)','ID / Passport (Back)','Driving Licence','Live Selfie'].map((label,i)=>`<a href="${esc(urls[i]||'')}" target="_blank" rel="noopener" class="text-gold-300 underline">Open ${label}</a>`).join('')}</div><div class="bg-white rounded-xl p-3"><div class="text-[10px] font-bold uppercase mb-1 text-black">Client Signature</div><img src="${esc(urls[4])}" alt="Client signature" class="h-24 mx-auto"/></div>`;
    const m=$('inspectDocsModal');m.classList.remove('hidden');m.classList.add('flex');
  };
  window.navigateTo = function (view,params={}) {
    ['view_home','view_account','view_new_customer','view_admin'].forEach(id=>$(id)?.classList.add('hidden'));
    if(view==='home'){$('view_home').classList.remove('hidden');history.pushState({},'', '/');}
    else if(view==='account'){$('view_account').classList.remove('hidden');history.pushState({},'','/account');renderAccountView();}
    else if(view==='admin'){$('view_admin').classList.remove('hidden');history.pushState({},'','/admin');renderAdminView();}
    else if(view==='new_customer'){$('view_new_customer').classList.remove('hidden');if(params.booking)history.pushState({},'','/new-customer?booking='+encodeURIComponent(params.booking));renderNewCustomerView();}
    window.scrollTo({top:0,behavior:'smooth'});
  };
  window.checkUrlRoute = function () {
    const p=location.pathname;
    if(p==='/admin'){ $('view_admin').classList.remove('hidden');renderAdminView(); }
    else if(p==='/account'){ $('view_account').classList.remove('hidden');renderAccountView(); }
    else if(p==='/new-customer'){ $('view_new_customer').classList.remove('hidden');renderNewCustomerView(); }
    else { $('view_home').classList.remove('hidden'); openVehicleFromQuery(); }
  };
  function openVehicleFromQuery(){
    if(location.pathname!=='/'||!new URLSearchParams(location.search).has('vehicle'))return;
    const id=new URLSearchParams(location.search).get('vehicle');
    if(typeof vehicles==='undefined'||!vehicles.some(v=>v.id===id)||typeof window.openInfoModal!=='function')return;
    window.openInfoModal(id);
  }
  if(client){client.auth.onAuthStateChange(()=>{setTimeout(()=>{updateNav();checkUrlRoute();},0);});}
  updateNav(); checkUrlRoute(); loadFleetCatalog();
})();


