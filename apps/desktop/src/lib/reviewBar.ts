export const reviewBar='<div class="ar-bar"><b>AI 助手</b><button data-a="prev" aria-label="上一处">‹</button><button data-a="jump" title="定位修改"></button><button data-a="next" aria-label="下一处">›</button><span></span><button data-a="no">拒绝</button><button data-a="yes">接受</button><button data-a="none">全部拒绝</button><button data-a="all">全部接受</button></div><div class="ar-diff"><del></del><ins></ins></div>'

export function nextDocument(action:string,row:{task:string;id:string},index:number,length:number){
  if(!window.desk||!document.documentElement.classList.contains('review-multiple'))return false
  if(action==='prev'&&index===0||action==='next'&&index===length-1){
    window.desk.send(action==='next'?'nextReview':'prevReview',{task:row.task,id:row.id})
    return true
  }
  return false
}
