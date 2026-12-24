import {frame,request,el,btn,tr} from './ui'

type Option={models?:string[];url?:string;api?:string;hasKey?:boolean}
type Config={names:Record<string,string>;default:string;secure:boolean;options:Record<string,Option>}

export async function providers(start?:string){
  const {body,footer,guard,warn,box,close}=frame(tr('Agent 与 API','Agents & API'),'wb-providers')
  let config:Config
  try{config=await request<Config>({op:'providers'})}catch(e){warn(e);return}
  if(!box.open)return
  const row=(label:string,control:HTMLInputElement|HTMLSelectElement)=>{
    control.setAttribute('aria-label',label)
    control.className='grow'
    const line=el('label','wb-row wb-section wrap')
    line.append(el('span','wb-title',label),control)
    body.append(line)
    return line
  }
  const choose=(entries:Record<string,string>)=>{
    const s=el('select')
    for(const [v,title]of Object.entries(entries))s.add(new Option(title,v))
    return s
  }
  const current=choose(config.names)
  current.value=start&&config.names[start]?start:config.default
  row(tr('配置助手','Configure'),current)
  const primary=choose(config.names)
  primary.value=config.default
  row(tr('默认助手','Default agent'),primary)
  const api=choose({'openai-completions':'OpenAI Chat Completions','anthropic-messages':'Anthropic Messages'})
  const kind=row(tr('接口协议','Protocol'),api)
  const base=el('input')
  base.type='url';base.autocomplete='off';base.spellcheck=false
  const endpoint=row(tr('API 地址','Base URL'),base)
  const model=el('input')
  model.placeholder=tr('多个模型 ID 用逗号分隔，首个为默认','Model IDs separated by commas, default first')
  model.autocomplete='off';model.spellcheck=false
  const models=row(tr('模型','Models'),model)
  const detect=btn(tr('自动检测','Detect models'),()=>guard(async()=>{
    const ids=await request<string[]>({op:'providerModels',data:{id:current.value,url:base.value.trim(),api:api.value,key:key.value.trim()}})
    model.value=ids.join(', ')
    help.textContent=tr('已检测 '+ids.length+' 个模型，保存后生效。','Detected '+ids.length+' models. Save to apply.')
  }),'link')
  models.append(detect)
  const key=el('input')
  key.type='password';key.autocomplete='new-password';key.spellcheck=false
  const secret=row(tr('API 密钥','API key'),key)
  const remove=el('label','wb-check')
  const check=el('input');check.type='checkbox'
  remove.append(check,tr('清除此连接保存的密钥','Forget the saved key'))
  const help=el('p','muted')
  const privacy=el('p','muted')
  body.append(remove,help,privacy)
  const draw=()=>{
    const id=current.value,o=config.options[id]
    const external=id!=='codex'
    kind.hidden=id!=='pi'
    endpoint.hidden=secret.hidden=!['pi','claude'].includes(id)
    models.hidden=!external
    detect.hidden=!['pi','claude'].includes(id)
    base.value=o.url||''
    base.placeholder=id==='pi'?'http://127.0.0.1:8000/v1':'https://api.anthropic.com'
    api.value=o.api||'openai-completions'
    model.value=(o.models||[]).join(', ')
    key.value=''
    key.placeholder=!config.secure?tr('系统密钥存储不可用，请用 CLI 配置','Use CLI credentials. System key store unavailable.'):
      o.hasKey?tr('已安全保存，留空保留原密钥','Already saved. Leave blank to keep it.'):
      tr('可留空，使用 CLI 凭据','Optional with CLI credentials')
    key.disabled=!config.secure
    remove.hidden=!o.hasKey;check.checked=false
    check.onchange=()=>{if(check.checked)key.value='';key.disabled=check.checked||!config.secure}
    help.textContent=id==='pi'?tr('沿用 Pi 自身配置，或填写 API 地址与模型 ID。使用 Chat Completions 时地址填到 /v1。','Use Pi’s configuration or add an endpoint and model ID. For Chat Completions include /v1.'):
      id==='claude'?tr('可使用 ANTHROPIC_API_KEY 和 ANTHROPIC_BASE_URL，或填写兼容 Messages API 的地址与密钥。','Use ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL, or enter a Messages API endpoint and key.'):
      id==='agy'?tr('沿用本机 agy 登录。用 agy models 查询可用模型。','Uses your existing agy login. Run agy models to list models.'):
      tr('沿用本机 Codex CLI 登录与原生会话。默认模型和推理强度在设置中调整。','Use the local Codex CLI login and native sessions. Adjust model and reasoning defaults in Settings.')
    privacy.hidden=!external
    privacy.textContent=tr('发送时会带上此连接的近期对话。助手可以按需读取当前项目中已打开的文稿。启用修改后，改动需审阅后保存。','Requests include recent messages for this connection. The agent can read open documents in this project. Enable edits to review and save proposed changes.')+
      (!endpoint.hidden?tr('密钥仅保存在本机。切换 API 地址会切换对话记录。',' Keys stay on this device. Different endpoints have separate conversations.'):'')
  }
  current.onchange=draw
  box.addEventListener('close',()=>{key.value=''})
  draw()
  const save=()=>guard(async()=>{
    config=await request<Config>({op:'providers',data:{id:current.value,default:primary.value,
      api:api.value,url:base.value.trim(),models:model.value,key:key.value.trim(),remove:check.checked}})
    key.value=''
    close()
  })
  footer.append(btn(tr('检查 CLI…','Check CLI…'),()=>{close();window.desk?.send('dependencies')},'link'),
    btn(tr('取消','Cancel'),close),btn(tr('保存','Save'),save,'primary'))
}
