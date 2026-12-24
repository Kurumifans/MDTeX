export type Target={line:number;endLine?:number;kind?:'label'|'text'|'page'|'chapter';value?:string;docx?:boolean}
export type Preview={line:number;endLine?:number;first:number;parts:string[]}
export function locate(doc:string|import('@codemirror/state').Text,target:Target):Preview
