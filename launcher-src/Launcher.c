#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>
#include <strsafe.h>
#define CAP 32768
static WCHAR root[CAP], runtime[CAP], entry[CAP], command[CAP], full[CAP];

static int failed(const WCHAR *msg) {
  MessageBoxW(NULL,msg,L"MDTeX",MB_ICONERROR | MB_OK);
  return 1;
}
static BOOL supported(const WCHAR *file) {
  static const WCHAR *const suffixes[]={
#include <Formats.generated.h>
  };
  const size_t len=wcslen(file);
  for(size_t i=0;i<sizeof(suffixes)/sizeof(suffixes[0]);++i){
    const size_t n=wcslen(suffixes[i]);
    if(len>n && !_wcsicmp(file+len-n,suffixes[i])) return TRUE;
  }
  return FALSE;
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE previous,LPWSTR args,int show) {
  DWORD len=GetModuleFileNameW(NULL,root,CAP);
  if (!len || len>=CAP || !wcsrchr(root,L'\\')) return failed(L"无法定位安装目录");
  *wcsrchr(root,L'\\')=0;
  if (FAILED(StringCchCatW(root,CAP,L"\\_mdtex_internal\\release-1.0.0")) ||
      FAILED(StringCchPrintfW(runtime,CAP,L"%s\\node_modules\\electron\\dist\\electron.exe",root)) ||
      FAILED(StringCchPrintfW(entry,CAP,L"%s\\apps\\desktop",root)) ||
      FAILED(StringCchPrintfW(command,CAP,L"\"%s\" \"%s\"",runtime,entry)))
    return failed(L"安装路径过长");
  int argc=0;
  LPWSTR *argv=CommandLineToArgvW(GetCommandLineW(),&argc);
  if (!argv) return failed(L"启动参数无效");
  for(int i=1;i<argc;i++){
    const WCHAR *s=argv[i];
    if (!wcscmp(s,L"--legacy") || !wcscmp(s,L"--native-tex")) continue;
    len=GetFullPathNameW(s,CAP,full,NULL);
    if (!len || len>=CAP || !wcsncmp(s,L"--",2) || wcschr(full,L'"') || !supported(full))
      return failed(L"无法识别文件格式或路径");
    if (FAILED(StringCchCatW(command,CAP,L" \"")) ||
        FAILED(StringCchCatW(command,CAP,full)) ||
        FAILED(StringCchCatW(command,CAP,L"\""))) return failed(L"文件路径过长");
  }
  LocalFree(argv);
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE",NULL);
  SetEnvironmentVariableW(L"VITE_DEV_SERVER_URL",NULL);
  SetEnvironmentVariableW(L"NODE_OPTIONS",NULL);
  STARTUPINFOW startup={0};
  startup.cb=sizeof(startup);
  PROCESS_INFORMATION process={0};
  if (!CreateProcessW(runtime,command,NULL,NULL,FALSE,CREATE_NO_WINDOW,NULL,root,&startup,&process))
    return failed(L"无法启动 MDTeX，请检查安装目录");
  CloseHandle(process.hThread);
  CloseHandle(process.hProcess);
  return 0;
}
