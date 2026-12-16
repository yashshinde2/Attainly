const $=s=>document.querySelector(s),modal=$('dialog'),main=$('main')
const paths={Home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',Academics:'m2 9 10-5 10 5-10 5Z M6 12v5q6 5 12 0v-5M22 9v7',Portfolio:'M3 6h18v15H3Z M9 6V3h6v3M3 11q9 4 18 0M12 12v3',Events:'M3 5h18v16H3ZM7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',bell:'M18 10a6 6 0 0 0-12 0c0 5-3 6-3 8h18c0-2-3-3-3-8ZM10 21h4M12 2v2',plus:'M5 12h14M12 5v14',next:'m9 6 6 6-6 6',arrow:'M4 12h16m-6-6 6 6-6 6',up:'M5 19 19 5M6 5h13v13',close:'M5 5l14 14M5 19 19 5',check:'m6 12 4 4 8-8M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',clock:'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',award:'M19 9a7 7 0 1 1-14 0 7 7 0 1 1 14 0M7 14 5 22l7-3 7 3-2-8M10 9l2 2 3-4'}
const i=(n,w=21)=>`<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[n]}"/></svg>`
const btn=(action,label,cls='',alt='')=>`<button type="button" class="${cls}" data-go="${action}" ${alt?'aria-label="'+alt+'"':''}>${label}</button>`
const esc=t=>t.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const school='D. Y. Patil School of Engineering and Management, Kolhapur'
let page='Home',file=false,grade=false,timer,records,events
function reset(){
file=grade=false
records=[['Campus Bus Tracker','Project','Next.js, PostgreSQL and MQTT · Live bus locations and estimated arrival times for students.',true],['Marathi OCR Digitizer','Project','Python, Tesseract and FastAPI · Searchable text from scanned question banks.',false],['Department Lab Inventory','Project','TypeScript and Prisma · Equipment loans and returns.',true],['Smart India Hackathon','Hackathon','National round · 2026',false],['Cloud Foundations','Certification','Cloud computing and deployment fundamentals.',true]]
events=[['18','Design systems workshop','2:00 pm · Seminar Hall'],['21','Campus coding sprint','10:00 am · Computer Lab'],['23','Project showcase','11:30 am · Auditorium'],['28','Research open day','9:30 am · Main Block']]
}
reset()
const art=n=>`<svg aria-hidden="true" class="thumb" viewBox="0 0 64 54" preserveAspectRatio="xMidYMid slice">${[
'<rect width="64" height="54" fill="#2040a3"/><path d="M0 42 64 14M20 0l24 54M0 14l64 29M4 0l24 54M50 0l-25 54" stroke="#4461c0" fill="none" stroke-width="4"/><path d="M-4 47 21 36Q26 34 23 27T28 17L65 2" fill="none" stroke="#84f8ed" stroke-width="3"/><circle cx="23" cy="27" r="5" fill="white"/><circle cx="46" cy="10" r="4" fill="#ff975b"/>',
'<rect width="64" height="54" fill="#ffb268"/><g transform="rotate(-12 32 27)"><rect x="14" y="6" width="35" height="46" rx="4" fill="#fff0d2"/><text x="20" y="33" font-size="23" fill="#b83f15">अ</text><path d="M20 39h23m-23 5h14" stroke="#ea8b50" stroke-width="2"/></g><path d="M5 27h54" stroke="#fa4e20" stroke-width="2"/>',
'<rect width="64" height="54" fill="#08645e"/><path d="m10 24 22 11 22-11v13L32 48 10 37Z" fill="#35b6a1"/><path d="M10 24 32 13l22 11-22 11Z" fill="#9ef6ce"/><path d="M20 12 32 6l12 6v12l-12 6-12-6Z" fill="#e1ffb0"/><path d="m20 12 12 6 12-6v12l-12 6-12-6Z" fill="#60d3b6"/><path d="M32 18v12m0 5v13" stroke="#087b6c"/>'
][n%3]}</svg>`
const chart=()=>`<section class="progress"><div class="line"><h2>Academic progress</h2>${page==='Home'?btn('Academics',i('up',19),'icon','See semester results'):'<span>Semester 6</span>'}</div><div class="number">8.74 <span>CGPA</span></div>
<svg class="chart" viewBox="0 0 360 100" role="img" aria-label="Cumulative GPA by semester, 8.12, 8.40, 8.32, 8.69, 8.74"><defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#9ebbff" stop-opacity=".48"/><stop offset="1" stop-color="#8297ff" stop-opacity="0"/></linearGradient></defs>
<path d="M17 12H343M17 40H343M17 68H343" stroke="#ffffff29" stroke-dasharray="3 4"/>
<path d="M17 65C48 65 70 40 98 40S152 48 180 48 234 15 262 15 315 10 343 10V79H17Z" fill="url(#fill)"/>
<path d="M17 65C48 65 70 40 98 40S152 48 180 48 234 15 262 15 315 10 343 10" stroke="#afcaff" stroke-width="3" fill="none"/><circle cx="343" cy="10" r="11" fill="#ff916344"/>
${[65,40,48,15,10].map((y,j)=>`<circle cx="${[17,98,180,262,343][j]}" cy="${y}" r="${j===4?5:3.6}" fill="${j===4?'#ff8a59':'#202750'}" stroke="white" stroke-width="2"><title>${grades[j]}</title></circle><text x="${[17,98,180,262,343][j]}" y="96" text-anchor="middle" font-size="13" fill="#d4dcff">Sem ${j+1}</text>`).join('')}</svg><div class="line"><span>Credits earned</span><b>124 / 160</b></div></section>`
const grades=['8.12','8.40','8.32','8.69','8.74']
const task=(a,icon,t,sub,label)=>btn(a,`<span class="tile ${a==='grade'?'blue':''}">${i(icon,25)}</span><span class="copy">${t}<small>${sub}</small></span><span class="secondary" style="display:flex;align-items:center;border-radius:10px;font-size:14px">${label}</span>`,'row task')
const tasks=()=>`${file?'':task('file','award','Smart India Hackathon','Completion certificate due 20 Dec','Add certificate')}${grade?'':task('grade','Academics','Confirm semester 5 results','Check your SGPA of 8.92','Review')}${file&&grade?'<p class="empty">'+i('check')+'You’re all caught up.</p>':''}`
const status=v=>`<span class="tag ${v?'':'waiting'}">${i(v?'check':'clock',15)}${v?'Verified':'In review'}</span>`
const row=(r,j)=>btn('r'+j,art(j)+`<span class="copy">${esc(r[0])}<small>${r[1]} · ${r[1]==='Project'?esc(r[2].split(' · ')[0]):'2026'}</small></span>`+status(r[3])+i('next',17),'row record')
const eventRow=(e,j)=>btn('e'+j,`<span class="day"><b>DEC</b>${e[0]}</span><span class="copy">${e[1]}<small>${e[3]?'Registered · ':''}${e[2]}</small></span>`+i('next',18),'row')
const head=(t,a)=>`<div class="line"><h2>${t}</h2>${a?btn(a,'View all '+i('arrow',17),'link'):''}</div>`
function render(){
const n=2-Number(file)-Number(grade)
$('nav').innerHTML=['Home','Academics','add','Portfolio','Events'].map(t=>t==='add'?btn('add',i('plus',25),'mobile create','Add record'):btn(t,'<span class="mobile">'+i(t)+'</span>'+t,t===page?'active':'')).join('')
$('nav .active').setAttribute('aria-current','page')
$('#tools').innerHTML=btn('search',i('search',23),'icon','Search')+btn('inbox',i('bell',23),'icon '+(n?'alert':''),'Notifications')+btn('profile','AD','avatar','Aarav Deshmukh profile and settings')
const title={Home:['Hi, Aarav','B.Tech Computer Science & Engineering · Semester 6'],Academics:['Academics','B.Tech Computer Science & Engineering · 2026–27'],Portfolio:['Portfolio',records.filter(r=>r[3]).length+' of '+records.length+' records verified'],Events:['Events','December 2026 · DYPSEM Kolhapur']}[page]
main.innerHTML=`<div class="title"><div><h1>${title[0]}${page==='Home'?'<span style="color:#ff5b33">.</span>':''}</h1><p>${title[1]}</p></div>${btn('add',i('plus')+'Add record','primary')}</div>`+
(page==='Home'?`<div class="grid"><section class="panel">${head('Needs attention <span class="count">'+n+'</span>')}${tasks()}</section>${chart()}<section class="panel">${head('Recent work','Portfolio')}${[...records.keys()].slice(5).reverse().concat([0,1,2]).slice(0,3).map(j=>row(records[j],j)).join('')}</section><section class="panel">${head('Upcoming events','Events')}${events.slice(0,3).map(eventRow).join('')}</section></div>`:
'<div class="wide">'+(page==='Academics'?chart()+'<section class="panel">'+head('Semester results')+(grade?'<p class="empty">Semester 5 SGPA confirmed · 8.92</p>':task('grade','Academics','Confirm semester 5 results','SGPA 8.92','Review'))+grades.map((g,k)=>'<div class="row"><span class="copy">Semester '+(k+1)+'</span>'+g+' CGPA</div>').reverse().join('')+'</section>':page==='Portfolio'?'<section class="panel"><div class="filters"><input aria-label="Search portfolio" placeholder="Search portfolio" type="search"><select aria-label="Filter by status"><option>All statuses</option><option>Verified</option><option>In review</option></select></div><div id="results"></div></section>':'<section class="panel">'+head('On campus')+events.map(eventRow).join('')+'</section>')+'</div>')+'<div class="foot">'+school+' · Student preview</div>'
if(page==='Portfolio'){const filter=()=>$('#results').innerHTML=find($('main input').value,$('main select').selectedIndex);$('main input').oninput=$('main select').onchange=filter;filter()}
}
function find(q,s=0,all=false){
const match=x=>x.join(' ').toLowerCase().includes(q.toLowerCase().trim())
return records.map((r,j)=>match(r.slice(0,3))&&(!s||r[3]===(s===1))?row(r,j):'').join('')+(all?events.map((e,j)=>match(e)?eventRow(e,j):'').join(''):'')||'<p class="empty">No matches. Try a shorter search.</p>'
}
function show(title,content){modal.innerHTML='<div class="line"><h2 id="heading">'+title+'</h2>'+btn('close',i('close'),'icon','Close')+'</div>'+content;modal.setAttribute('aria-labelledby','heading');if(!modal.open)modal.showModal();modal.scrollTop=0}
function done(msg){modal.close();render();clearTimeout(timer);$('aside').textContent=msg;timer=setTimeout(()=>$('aside').textContent='',3000)}
function go(a){
if(['Home','Academics','Portfolio','Events'].includes(a)){page=a;modal.close();render();window.scrollTo(0,0);return}
if(a==='close')return modal.close()
if(a==='inbox')return show('Needs attention',tasks())
if(a==='search'){show('Search','<input type="search" aria-label="Search records and events" placeholder="Search records and events"><div id="hits"></div>');const q=$('dialog input');q.oninput=()=>$('#hits').innerHTML=find(q.value,0,true);q.oninput();q.focus();return}
if(a==='profile')return show('Aarav Deshmukh','<p>Student · Computer Science & Engineering</p><p>'+school+'</p><small>This preview uses sample data. Changes last until you reload the page.</small>'+btn('theme',document.body.classList.contains('dark')?'Use light mode':'Use dark mode','secondary')+btn('reset','Reset preview','secondary'))
if(a==='theme'){document.body.classList.toggle('dark');return go('profile')}
if(a==='reset'){reset();page='Home';return done('Preview reset')}
if(a==='grade')return show('Review semester 5','<p>Check these values against your marksheet before confirming.</p><div class="row">Semester GPA · 8.92</div><div class="row">Cumulative GPA · 8.74</div>'+btn('confirm','Confirm results','primary')+btn('close','Review later','secondary'))
if(a==='confirm'){grade=true;return done('Semester 5 results confirmed')}
if(a==='file')return show('Smart India Hackathon','<p>Try submitting a completion certificate using a sample PDF. No personal files are needed.</p><div class="row">'+i('award')+' Sample certificate.pdf</div>'+btn('attach','Submit sample for review','primary'))
if(a==='attach'){file=true;return done('Sample certificate added for review')}
if(a==='add'){
show('Add record','<form><label>Record type<select><option>Project</option><option>Certification</option><option>Hackathon</option><option>Internship</option></select></label><label>Title<input required maxlength="90" placeholder="Give your work a name"></label><label>Details (optional)<input maxlength="120" placeholder="Tools, organisation or outcome"></label><small>Saved in this preview only.</small><button class="primary">Add to portfolio</button></form>')
$('form').onsubmit=e=>{e.preventDefault();const [type,t,d]=$('form').elements;if(!t.value.trim()){t.focus();return}records.push([t.value.trim(),type.value,d.value.trim()||'Details pending',false]);page='Portfolio';done('Record added to portfolio');main.querySelector('#results').lastElementChild.scrollIntoView({block:'center'})};return}
const j=Number(a.slice(1)),e=events[j],r=records[j]
if(a.startsWith('e'))return show(e[1],'<p>'+e[0]+' December 2026 · '+e[2]+'</p>'+btn('j'+j,e[3]?'Cancel registration':'Register for event','primary'))
if(a.startsWith('j')){e[3]=!e[3];return done(e[3]?'Registration confirmed':'Registration cancelled')}
if(a.startsWith('r'))return show(esc(r[0]),'<div class="group">'+r[1]+status(r[3])+'</div><p>'+esc(r[2])+'</p>'+(j===3?(file?'<small>Sample certificate submitted</small>':btn('file','Add certificate','primary')):''))
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-go]');if(b)go(b.dataset.go)})
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='k'&&!modal.open){e.preventDefault();go('search')}})
render()
