#!/usr/bin/env python3
"""Render the hand-laid, Figma-importable SVG boards for VEYRA system design."""
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).parent
BG = '#F3F6FA'; INK = '#18263A'; MUTED = '#63748A'; LINE = '#A7B5C6'
TEAL = '#168F8A'; BLUE = '#4375D3'; PURPLE = '#7959C7'; AMBER = '#C78228'; RED = '#C45C68'; WHITE = '#FFFFFF'

def esc(x): return escape(str(x))
def start(title, subtitle, w=1600, h=1100, code='VEYRA / SYSTEM DESIGN'):
    return [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
            '<defs><marker id="arrow" markerWidth="9" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0,0 L9,4 L0,8 z" fill="#8091A7"/></marker><marker id="arrowTeal" markerWidth="9" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0,0 L9,4 L0,8 z" fill="#168F8A"/></marker><filter id="shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="5" stdDeviation="8" flood-color="#26384D" flood-opacity=".08"/></filter></defs>',
            f'<rect width="100%" height="100%" fill="{BG}"/>',
            f'<text x="64" y="48" fill="{TEAL}" font-family="Inter,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="2">{esc(code)}</text>',
            f'<text x="64" y="102" fill="{INK}" font-family="Inter,Arial,sans-serif" font-size="38" font-weight="700">{esc(title)}</text>',
            f'<text x="64" y="136" fill="{MUTED}" font-family="Inter,Arial,sans-serif" font-size="17">{esc(subtitle)}</text>',
            f'<line x1="64" y1="162" x2="{w-64}" y2="162" stroke="#DDE5EE" stroke-width="1.5"/>']
def finish(parts, name):
    parts.append('</svg>'); (OUT/name).write_text('\n'.join(parts), encoding='utf-8')
def txt(p,x,y,s,size=16,color=INK,weight=400,anchor='start',family='Inter,Arial,sans-serif'):
    p.append(f'<text x="{x}" y="{y}" fill="{color}" font-family="{family}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{esc(s)}</text>')
def rect(p,x,y,w,h,fill=WHITE,stroke='#DCE5EF',r=14,sw=1.5,shadow=False):
    filt=' filter="url(#shadow)"' if shadow else ''
    p.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{filt}/>')
def line(p,x1,y1,x2,y2,color=LINE,sw=2,dash=None,arrow=False):
    d=f' stroke-dasharray="{dash}"' if dash else ''; a=' marker-end="url(#arrow)"' if arrow else ''
    p.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{sw}"{d}{a}/>')
def path(p,d,color=LINE,sw=2,dash=None,arrow=True):
    ds=f' stroke-dasharray="{dash}"' if dash else ''; a=' marker-end="url(#arrow)"' if arrow else ''
    p.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"{ds}{a}/>')
def badge(p,x,y,label,color=TEAL):
    w=max(86, len(label)*7+26); rect(p,x,y-20,w,28,'#E8F4F3','none',14,0)
    txt(p,x+w/2,y,label,11,color,700,'middle')
def panel(p,x,y,w,h,title,color=TEAL,sub=None):
    rect(p,x,y,w,h,WHITE,'#DCE5EF',18,1.4,True); rect(p,x,y,w,48,'#EAF1F7','none',18,0)
    p.append(f'<path d="M{x} {y+30} v-12 q0-18 18-18 h{w-36} q18 0 18 18 v12" fill="#EAF1F7"/>')
    p.append(f'<rect x="{x}" y="{y}" width="5" height="48" rx="2.5" fill="{color}"/>')
    txt(p,x+20,y+31,title,16,INK,700)
    if sub: txt(p,x+w-18,y+30,sub,11,MUTED,600,'end')
def pill_node(p,cx,cy,w,h,label,color=TEAL):
    p.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{w/2}" ry="{h/2}" fill="{WHITE}" stroke="{color}" stroke-width="2" filter="url(#shadow)"/>')
    words=label.split('\n'); step=19; base=cy-(len(words)-1)*step/2+5
    for i,t in enumerate(words): txt(p,cx,base+i*step,t,15,INK,600,'middle')
def actor(p,x,y,label,color=BLUE):
    p.append(f'<circle cx="{x}" cy="{y}" r="15" fill="{WHITE}" stroke="{color}" stroke-width="3"/>')
    line(p,x,y+15,x,y+55,color,3); line(p,x-24,y+31,x+24,y+31,color,3); line(p,x,y+55,x-21,y+80,color,3); line(p,x,y+55,x+21,y+80,color,3)
    txt(p,x,y+108,label,15,INK,700,'middle')
def card(p,x,y,w,h,title,lines,color=TEAL,small=14):
    rect(p,x,y,w,h,WHITE,'#CFD9E5',12,1.4,True); rect(p,x,y,w,34,color,'none',12,0)
    p.append(f'<rect x="{x}" y="{y+23}" width="{w}" height="11" fill="{color}"/>')
    txt(p,x+14,y+23,title,15,WHITE,700)
    for i,s in enumerate(lines): txt(p,x+14,y+58+i*21,s,small,INK if not s.startswith('+') else MUTED,400)
def save(name, parts): finish(parts,name)

# 1) Use-case UML board
p=start('Use-case map','Actors and capabilities across the local CLI and the web portal.',1800,1190)
panel(p,350,200,1090,820,'VEYRA SYSTEM',TEAL,'WEB + LOCAL CLI')
panel(p,385,265,635,700,'WEB PORTAL',BLUE)
panel(p,1045,265,365,700,'LOCAL CLI',PURPLE)
# Use cases
uc=[(680,360,220,64,'Sign in / sign out',BLUE),(680,490,240,70,'Change password / request reset',BLUE),(680,635,240,70,'Submit scope / use assistant',BLUE),(680,790,250,70,'Manage provider / export CLI',BLUE),(680,915,220,64,'Review findings / reports',BLUE),
    (1225,370,250,64,'Create local engagement',PURPLE),(1225,505,260,72,'Confirm each action',PURPLE),(1225,650,250,64,'Run scoped CLI tools',PURPLE),(1225,790,260,70,'Record findings + audit',PURPLE)]
for cx,cy,w,h,label,c in uc: pill_node(p,cx,cy,w,h,label,c)
# Actors outside system
actor(p,150,355,'Client',BLUE); actor(p,150,700,'Local CLI operator',PURPLE)
actor(p,1620,355,'Owner / Admin',AMBER); actor(p,1620,625,'Employee / Staff',AMBER); actor(p,1620,895,'LLM Provider',TEAL)
# relationship connectors (simple UML associations)
for a,b in [((174,385),(555,360)),((174,385),(555,490)),((174,385),(555,635)),((174,385),(555,790)),((174,385),(555,915)),((174,730),(1095,370)),((174,730),(1095,505)),((174,730),(1095,650)),((174,730),(1095,790)),((1596,385),(805,490)),((1596,385),(805,790)),((1596,385),(805,915)),((1596,655),(805,915)),((1596,925),(805,635)),((1596,925),(1095,650))]:
    line(p,*a,*b,'#AAB8C8',1.4)
# Repaint use cases over connectors
for cx,cy,w,h,label,c in uc: pill_node(p,cx,cy,w,h,label,c)
# Boundary note
badge(p,1380,1070,'WEB TOOL EXECUTION DISABLED',RED)
txt(p,350,1080,'Web assistant is tool-free. CLI actions are local and individually confirmed.',14,MUTED)
save('use-case.svg',p)

# 2) Sequence diagram
p=start('Sequence · client password reset','A client requests help; an administrator triggers a password change without setting the new password.',1700,1510)
xs=[150,470,810,1150,1510]; labels=['Client','Portal UI','Platform API','Operations DB','Owner / Admin']; cols=[BLUE,BLUE,TEAL,AMBER,PURPLE]
for x,l,c in zip(xs,labels,cols):
    rect(p,x-105,190,210,58,WHITE,'#D7E1EC',14,1.5,True); rect(p,x-105,190,5,58,c,'none',2,0); txt(p,x,226,l,17,INK,700,'middle'); line(p,x,248,x,1390,'#B8C5D3',1.4,'7 8')
# message helper

def msg(y,a,b,label,ret=False,color=TEAL):
    x1,x2=xs[a],xs[b]
    line(p,x1,y,x2,y,color,1.8,'5 5' if ret else None,True)
    txt(p,(x1+x2)/2,y-9,label,13,INK,500,'middle')
# section bands
rect(p,48,270,1604,34,'#E4F1F0','none',10,0); txt(p,66,293,'01  /  REQUEST + ADMIN TRIAGE',12,TEAL,700)
msg(345,0,1,'Click “Request a password reset”'); msg(390,1,2,'POST /api/client/password-reset-request + CSRF')
msg(435,2,3,'Set request timestamp; append audit event'); msg(480,3,2,'Commit transaction',True)
msg(525,2,1,'Return requestedAt'); msg(570,1,0,'Show request sent',True)
msg(615,4,1,'Open client seats'); msg(660,1,2,'GET client seats'); msg(705,2,3,'Read user + request timestamp'); msg(750,3,2,'Seat rows',True)
msg(795,2,1,'Include reset request status'); msg(840,1,4,'Display pending request',True)
msg(885,4,1,'Choose “Reset password” (no password input)'); msg(930,1,2,'POST /users/{id}/password-reset + CSRF')
msg(975,2,3,'Lock active client row; set must_change_password'); msg(1020,2,3,'Revoke active sessions; clear request; audit')
msg(1065,3,2,'Commit atomically',True); msg(1110,2,1,'Reset complete'); msg(1155,1,4,'Confirm session revocation',True)
rect(p,48,1190,1604,34,'#FFF2DF','none',10,0); txt(p,66,1213,'02  /  NEXT SIGN-IN + PASSWORD CHANGE',12,AMBER,700)
msg(1265,0,2,'Sign in with existing password'); msg(1310,2,3,'Verify hash; read must_change_password=true')
msg(1355,3,2,'Create new session',True); msg(1400,2,1,'Require password update'); msg(1445,0,2,'Submit new password; hash + clear flag + revoke session')
txt(p,66,1480,'Existing sessions are invalidated. The client chooses the new password; no reset secret is emailed.',13,MUTED)
save('sequence-password-reset.svg',p)

# 3) UML class / component board
p=start('Class / component architecture','Major runtime services, their responsibilities, and the data models they coordinate.',1800,1310)
panel(p,55,190,790,790,'LOCAL CLI RUNTIME',PURPLE,'LOCAL FILES')
panel(p,875,190,870,790,'WEB PORTAL RUNTIME',BLUE,'SERVER + BROWSER')
card(p,85,260,300,120,'CLI entrypoint',['Interactive REPL / commands','Reads local .env and engagement'],PURPLE)
card(p,490,260,315,120,'AgentLoop',['Routes task to skill + model','Requests per-action approval'],PURPLE)
card(p,85,440,300,138,'ToolRegistry',['register(tool) / getTool(name)','Lists registered local tools'],PURPLE)
card(p,490,440,315,138,'ScopeGuard + Approval',['checkScope(target)','Human confirms each action'],PURPLE)
card(p,85,650,300,138,'FindingsStore + LocalAudit',['Create / update findings','Append local audit events'],PURPLE)
card(p,490,650,315,138,'ProviderRouter',['OpenAI-compatible / Anthropic','Ollama adapters'],PURPLE)
# Web components
card(p,910,260,350,120,'PortalServer',['Static portal + HTTP entrypoint','Origin / security headers'],BLUE)
card(p,1300,260,400,120,'PlatformAPI',['Auth, CSRF, role checks','Client + staff route handlers'],BLUE)
card(p,910,440,350,138,'PasswordService',['scrypt password hashes','Sessions + forced password change'],TEAL)
card(p,1300,440,400,138,'OpsStore',['Privileged server-only transaction','Admin, auth, provider, audit data'],TEAL)
card(p,910,650,350,138,'TenantRepository',['Tenant-scoped queries','Engagements / findings / plans'],BLUE)
card(p,1300,650,400,138,'ClientProviderService',['Encrypted per-seat key','Tool-free chat + CLI archive'],BLUE)
# lower domain/external packages
panel(p,55,1020,1690,220,'DOMAIN + EXTERNAL SYSTEMS',AMBER)
card(p,85,1085,280,120,'Account domain',['Tenant · User · Credential','WebSession'],AMBER)
card(p,395,1085,300,120,'Engagement domain',['Engagement · Finding','AuditEvent · PlanRequest'],AMBER)
card(p,725,1085,300,120,'PostgreSQL',['RLS tenant role','Ops BYPASSRLS role'],AMBER)
card(p,1055,1085,290,120,'Provider APIs',['OpenRouter · Anthropic','DeepSeek · Ollama'],AMBER)
card(p,1375,1085,325,120,'Safety boundary',['Web tool execution disabled','CLI is separate local execution'],RED)
# connectors behind-ish (draw over open gaps)
for a,b,c in [((385,320),(490,320),PURPLE),((385,500),(490,500),PURPLE),((385,710),(490,710),PURPLE),((805,500),(490,500),PURPLE),
              ((1260,320),(1300,320),BLUE),((1500,380),(1085,440),TEAL),((1500,380),(1500,440),TEAL),((1085,578),(1085,650),BLUE),((1500,578),(1500,650),BLUE),
              ((1085,788),(1085,1085),AMBER),((1500,788),(870,1085),AMBER),((640,788),(540,1085),AMBER),((870,1145),(725,1145),AMBER),((1500,788),(1200,1085),AMBER)]:
    path(p,f'M{a[0]} {a[1]} L{b[0]} {b[1]}',c,1.8,arrow=True)
txt(p,85,1005,'CLI runtime reads/writes local engagement and finding files; it does not call the web portal.',13,MUTED)
save('class-architecture.svg',p)

# 4) Activity flow board
p=start('Activity · client portal and account recovery','Authentication gates every route; reset requests are visible to admins and handled without choosing a password for the client.',1700,1550)
# lanes
lane_w=365; lane_x=[55,430,805,1180]; lane_names=['CLIENT / ADMIN','PORTAL UI','PLATFORM API','OPERATIONS DB']
for x,n,c in zip(lane_x,lane_names,[BLUE,BLUE,TEAL,AMBER]):
    rect(p,x,190,lane_w,1280,WHITE,'#DDE5EE',16,1.2); rect(p,x,190,lane_w,48,'#EAF1F7','none',16,0); p.append(f'<rect x="{x}" y="222" width="{lane_w}" height="16" fill="#EAF1F7"/>'); txt(p,x+18,221,n,13,c,700)
# nodes and helper

def box(cx,cy,w,h,label,c=BLUE,shape='box'):
    if shape=='diamond':
        pts=f'{cx},{cy-h/2} {cx+w/2},{cy} {cx},{cy+h/2} {cx-w/2},{cy}'
        p.append(f'<polygon points="{pts}" fill="#FFF8E9" stroke="{c}" stroke-width="2" filter="url(#shadow)"/>')
        lines=label.split('\n'); st=cy-(len(lines)-1)*17/2+5
        for i,s in enumerate(lines): txt(p,cx,st+i*17,s,13,INK,600,'middle')
    elif shape=='start':
        p.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{w/2}" ry="{h/2}" fill="#E9F5F3" stroke="{c}" stroke-width="2"/>'); txt(p,cx,cy+5,label,14,INK,700,'middle')
    else:
        rect(p,cx-w/2,cy-h/2,w,h,WHITE,c,12,1.7,True)
        for i,s in enumerate(label.split('\n')): txt(p,cx,cy-(len(label.split('\n'))-1)*9+i*18+5,s,13,INK,600,'middle')
# flow positions across lanes
box(235,290,190,48,'Start / open portal',TEAL,'start'); box(235,365,260,62,'Enter credentials',BLUE)
box(615,365,275,62,'Submit sign-in form',BLUE); box(985,365,290,62,'Verify hash + account status',TEAL); box(1360,365,290,62,'Read credentials / status',AMBER)
box(985,465,230,90,'Valid account?',AMBER,'diamond'); box(615,465,240,58,'Show generic error',RED)
box(985,575,270,74,'must_change_password?',AMBER,'diamond'); box(615,575,275,70,'Mandatory change form',BLUE)
box(985,680,290,70,'Hash new password; clear flag',TEAL); box(1360,680,290,70,'Update credential + revoke session',AMBER)
box(235,795,250,68,'Sign in again',BLUE); box(615,795,280,68,'Open role-appropriate workspace',BLUE)
box(235,930,280,68,'Request reset assistance',BLUE); box(985,930,290,68,'Store timestamp + audit event',TEAL); box(1360,930,290,68,'Persist user request timestamp',AMBER)
box(235,1080,280,76,'Admin triggers reset\n(no password supplied)',PURPLE); box(615,1080,280,68,'Show pending request on seat',BLUE)
box(985,1080,290,76,'Set must-change; clear request',PURPLE); box(1360,1080,290,76,'Revoke sessions + append event',AMBER)
box(235,1240,280,66,'Next login with existing password',BLUE); box(985,1240,290,68,'Create session with change-required state',TEAL)
# connectors between swim lanes/steps
for a,b,col in [((235,314),(235,334),BLUE),((365,365),(477,365),BLUE),((752,365),(840,365),TEAL),((1130,365),(1215,365),AMBER),((1360,400),(985,420),TEAL),((870,465),(735,465),RED),((615,494),(615,540),BLUE),((985,510),(985,530),TEAL),((870,575),(752,575),BLUE),((752,575),(840,680),TEAL),((985,620),(985,645),TEAL),((1130,680),(1215,680),AMBER),((1215,715),(1130,715),TEAL),((615,829),(615,895),BLUE),((365,930),(840,930),TEAL),((1130,930),(1215,930),AMBER),((365,1080),(477,1080),BLUE),((752,1080),(840,1080),PURPLE),((1130,1080),(1215,1080),AMBER),((235,1118),(235,1205),BLUE),((365,1240),(840,1240),TEAL)]:
    line(p,*a,*b,col,1.8,arrow=True)
# Branches, password-change handoff, and the admin's pending-request view.
path(p,'M1120 575 L1145 575 L1145 735 L770 735 L770 795 L755 795',BLUE,1.8,arrow=True)
path(p,'M840 1240 L790 1240 L790 575 L752 575',PURPLE,1.8,arrow=True)
path(p,'M1215 948 L1188 948 L1188 1010 L755 1010 L755 1080',TEAL,1.8,arrow=True)
# labels and notes
badge(p,68,1420,'ALT: INVALID LOGIN → GENERIC ERROR',RED); badge(p,430,1420,'RESET REQUEST IS IDEMPOTENT',TEAL); badge(p,825,1420,'NO EMAIL OR RESET TOKEN',AMBER); badge(p,1210,1420,'WEB TOOL EXECUTION DISABLED',RED)
save('activity-client-portal.svg',p)

# 5) Database ERD
p=start('Database ERD','PostgreSQL persistence model: account security, tenant records, reviews, provider configuration, and audit.',2300,1740)
# domain lane backgrounds
for x,y,w,h,title,color in [(45,190,690,400,'IDENTITY + TENANCY',BLUE),(770,190,720,400,'ENGAGEMENT + EVIDENCE',TEAL),(1525,190,730,400,'PLATFORM + PROVIDERS',PURPLE),(45,625,1080,455,'REVIEW RECORDS',AMBER),(1160,625,1095,455,'EXECUTION SHAPES + INTAKE',RED),(45,1115,2210,500,'RELATIONSHIPS / INTEGRITY',TEAL)]:
    panel(p,x,y,w,h,title,color)
# ER cards compact and consistent

TABLES=[]
def draw_table(x,y,w,title,fields,color=BLUE):
    h=42+len(fields)*21
    rect(p,x,y,w,h,WHITE,'#CAD6E3',10,1.3,True); rect(p,x,y,w,31,color,'none',10,0); p.append(f'<rect x="{x}" y="{y+20}" width="{w}" height="11" fill="{color}"/>')
    txt(p,x+12,y+21,title,13,WHITE,700)
    for i,f in enumerate(fields): txt(p,x+12,y+51+i*21,f,11.5,INK,500)
    return (x,y,w,h)
def table(x,y,w,title,fields,color=BLUE):
    TABLES.append((x,y,w,title,fields,color))
    return draw_table(x,y,w,title,fields,color)
# top rows tables
T={}
T['tenants']=table(65,250,205,'tenants',['PK id','name, status','review_revision'],BLUE)
T['users']=table(300,250,230,'users',['PK id · FK tenant_id','email, role, status','password_reset_requested_at'],BLUE)
T['credentials']=table(555,250,155,'web_credentials',['PK/FK user_id','password_hash','must_change_password'],BLUE)
T['sessions']=table(65,390,205,'web_sessions',['PK token_hash','FK user_id, csrf_hash','expires_at, revoked_at'],BLUE)
T['tenantprovider']=table(300,390,230,'client_provider_settings',['PK/FK user_id · FK tenant_id','provider, model, ownership','key_envelope, revision'],PURPLE)
T['loginlimits']=table(555,390,155,'login_rate_limits',['PK bucket_hash','attempts, expires_at'],BLUE)
T['engagements']=table(790,250,225,'engagements',['PK id · FK tenant_id','FK created_by_user_id','target, status, attestation','review_revision'],TEAL)
T['findings']=table(1040,250,205,'findings',['PK id · FK tenant_id','FK engagement_id','title, state, severity'],TEAL)
T['history']=table(1270,250,195,'finding_history',['PK id · FK finding_id','tenant_id, state, at'],TEAL)
T['audit']=table(790,410,225,'audit_events',['PK id · FK tenant_id','FK engagement_id','kind, data, ts'],TEAL)
T['platformevents']=table(1545,250,220,'platform_events',['PK id · FK actor_user_id','FK tenant_id, action','subject_id, data, ts'],PURPLE)
T['globalprovider']=table(1785,250,200,'provider_settings',['PK singleton','model, key_envelope','updated_at'],PURPLE)
T['leads']=table(2005,250,220,'leads',['PK id','company / contact','authorization, status'],PURPLE)
# review row
T['manualreq']=table(65,690,230,'manual_plan_requests',['PK id · FK tenant_id','FK engagement_id, requested_by','intent, scope_snapshot','expires_at'],AMBER)
T['manualdec']=table(320,690,225,'manual_plan_decisions',['PK id · FK request_id','FK reviewer_user_id','decision, reason'],AMBER)
T['structreq']=table(570,690,250,'structured_plan_requests',['PK id · FK tenant_id','FK engagement_id, requested_by','action + scope snapshots','plan_digest, expires_at'],AMBER)
T['structdec']=table(845,690,220,'structured_plan_decisions',['PK id · FK request_id','FK reviewer_user_id','decision, reason'],AMBER)
T['structrev']=table(65,865,230,'structured_plan_revocations',['PK id · FK request_id','FK reviewer_user_id','reason, created_at'],AMBER)
# execution shapes and intake
T['agent']=table(1185,690,230,'agent_sessions*',['PK id · FK tenant_id','FK engagement_id','started_by_user_id, status'],RED)
T['approvals']=table(1440,690,245,'plan_approvals*',['PK id · FK agent_session_id','tenant_id, intent, tools','targets, status, expires_at'],RED)
rect(p,1710,690,495,150,'#FFF8E9','#E9D5B2',12,1.4)
txt(p,1730,725,'RESET REQUEST STATE',13,AMBER,700)
txt(p,1730,760,'Stored on users.password_reset_requested_at.',12,INK,500)
txt(p,1730,788,'No reset token table or email workflow.',12,INK,500)
txt(p,1730,816,'Admin reset also revokes web_sessions.',12,INK,500)
# relationship connector map, clear lines with labels beneath header
rels=[((530,292),(790,292),'tenant 1 : N'),((270,292),(300,292),'tenant 1 : N'),((530,292),(555,292),'user 1 : 1'),((415,332),(165,390),'user 1 : N'),((415,332),(415,390),'user 1 : 0..1'),((1015,292),(1040,292),'1 : N'),((1245,292),(1270,292),'1 : N'),((1015,330),(900,410),'1 : N'),((295,715),(320,715),'1 : 0..1'),((820,715),(845,715),'1 : 0..1'),((820,730),(180,865),'1 : 0..1'),((1415,715),(1440,715),'1 : N'),((270,292),(1545,292),'actor'),((270,292),(65,292),'tenant'),((270,292),(65,715),'tenant'),((1015,292),(65,715),'engagement'),((1015,292),(570,715),'engagement'),((530,292),(65,715),'requester'),((530,292),(570,715),'requester')]
for (x1,y1),(x2,y2),lab in rels:
    # Route orthogonally; table cards are redrawn over connectors below.
    if x1==x2: d=f'M{x1} {y1} L{x2} {y2}'
    else:
        mid=(x1+x2)/2; d=f'M{x1} {y1} L{mid} {y1} L{mid} {y2} L{x2} {y2}'
    path(p,d,'#97A7B9',1.25,arrow=True)
    txt(p,(x1+x2)/2,min(y1,y2)-8,lab,9.5,MUTED,600,'middle')
# Redraw cards above relationship lines for legibility.
for args in TABLES: draw_table(*args)
txt(p,72,1190,'* Schema-only execution artifacts; not wired to web execution.',13,RED,700)
txt(p,72,1225,'RLS protects tenant-scoped tables for the runtime role. `veyra_ops_runtime` is server-only and BYPASSRLS.',13,MUTED)
txt(p,72,1260,'Events/history are append-only in normal application paths. Platform settings/leads are global records.',13,MUTED)
txt(p,72,1300,'Composite tenant foreign keys bind tenant-owned rows. Provider secrets are stored as encrypted envelopes.',13,MUTED)
# Legend
badge(p,72,1370,'PK PRIMARY KEY',BLUE); badge(p,250,1370,'FK FOREIGN KEY',TEAL); badge(p,430,1370,'TENANT-SCOPED / RLS',PURPLE); badge(p,700,1370,'GLOBAL PLATFORM DATA',AMBER)
save('database-erd.svg',p)
