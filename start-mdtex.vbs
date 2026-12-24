Option Explicit

Dim shell, fso, scriptDir, cmdPath, logPath, argLine, exitCode
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
cmdPath = fso.BuildPath(scriptDir, "start-mdtex.cmd")
logPath = fso.BuildPath(scriptDir, "mdtex-launcher.log")

If Not fso.FileExists(cmdPath) Then
  MsgBox "MDTeX launcher is missing: " & vbCrLf & cmdPath, vbCritical + vbOKOnly, "MDTeX Launcher"
  WScript.Quit 1
End If

argLine = BuildArgumentLine(WScript.Arguments)
exitCode = shell.Run(BuildCommand(cmdPath, logPath, argLine), 0, True)

If exitCode <> 0 Then
  MsgBox "MDTeX failed to start." & vbCrLf & vbCrLf & "See log:" & vbCrLf & logPath, vbCritical + vbOKOnly, "MDTeX Launcher"
ElseIf HasArgument(WScript.Arguments, "--help") Or HasArgument(WScript.Arguments, "--build-only") Then
  shell.Run "notepad.exe " & Quote(logPath), 1, False
End If

WScript.Quit exitCode

Function BuildCommand(cmdFile, logFile, args)
  BuildCommand = "cmd.exe /c """ & Quote(cmdFile) & args & " > " & Quote(logFile) & " 2>&1"""
End Function

Function BuildArgumentLine(arguments)
  Dim index, buffer
  buffer = ""

  For index = 0 To arguments.Count - 1
    buffer = buffer & " " & Quote(arguments.Item(index))
  Next

  BuildArgumentLine = buffer
End Function

Function HasArgument(arguments, expected)
  Dim index

  For index = 0 To arguments.Count - 1
    If LCase(arguments.Item(index)) = LCase(expected) Then
      HasArgument = True
      Exit Function
    End If
  Next

  HasArgument = False
End Function

Function Quote(value)
  Quote = """" & Replace(value, """", """""") & """"
End Function
