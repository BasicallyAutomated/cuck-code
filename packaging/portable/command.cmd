@echo off
rem Runs the command on the Node this download carries, from wherever it was unpacked.
"%~dp0..\runtime\node.exe" --disable-warning=ExperimentalWarning "%~dp0..\launch.mjs" %*
