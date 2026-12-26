$src = @'
using System;using System.Drawing;using System.Windows.Forms;
public static class P{[STAThread]public static void Main(){Application.EnableVisualStyles();
var f=new Form{Text="\uD654\uD6FC \uAD00\uB9AC \uD504\uB85C\uADF8\uB7A8 v1.0.15",StartPosition=FormStartPosition.Manual,Location=new Point(40,40),ClientSize=new Size(900,560)};
var a=new TextBox{Location=new Point(50,50),Width=200,Font=new Font("Arial",14),Text=""};
var b=new TextBox{Location=new Point(50,150),Width=200,Font=new Font("Arial",14),UseSystemPasswordChar=true};
var c=new TextBox{Location=new Point(50,250),Width=200,Font=new Font("Arial",14),PasswordChar='*'};
var s=new Button{Location=new Point(400,50),Size=new Size(120,40),Text="Save"};
s.Click+=delegate{MessageBox.Show(f,"saved","ok");};
f.Controls.AddRange(new Control[]{a,b,c,s});f.Shown+=delegate{f.TopMost=true;f.Activate();f.TopMost=false;Console.WriteLine("ready");};
Application.Run(f);}}
'@
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Windows.Forms,System.Drawing -OutputAssembly "$PSScriptRoot\nenova.exe" -OutputType WindowsApplication
