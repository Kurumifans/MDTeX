Option Explicit
Dim shell, fs, root, exe, entry
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
root = fs.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
exe = fs.BuildPath(root, "node_modules\electron\dist\electron.exe")
entry = fs.BuildPath(root, "apps\desktop")
If Not fs.FileExists(exe) Or Not fs.FileExists(fs.BuildPath(root, "apps\desktop\dist\native.html")) Then
  MsgBox "Build the native preview first.", 48, "MDTeX"
  WScript.Quit 1
End If
Dim command, env, result
Set env = shell.Environment("PROCESS")
If env("ELECTRON_RUN_AS_NODE") <> "" Then env.Remove "ELECTRON_RUN_AS_NODE"
command = Chr(34) & exe & Chr(34) & " " & Chr(34) & entry & Chr(34) & " --native-tex"
Dim arg
For Each arg In WScript.Arguments.Unnamed
  If LCase(fs.GetExtensionName(arg)) = "tex" And fs.FileExists(arg) Then
    command = command & " " & Chr(34) & fs.GetAbsolutePathName(arg) & Chr(34)
    Exit For
  End If
Next
If WScript.Arguments.Named.Exists("probe") Then
  result = shell.Run(command & " --probe", 0, True)
  WScript.Quit result
Else
  shell.Run command, 1, False
End If
