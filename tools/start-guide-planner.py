from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white, black
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
W,H=A4; G=HexColor('#1c7a3a'); M=56
c=canvas.Canvas('1 Start Here Guide.pdf',pagesize=A4); c.setTitle('Cost Planner: start here')
c.setFillColor(G); c.rect(0,H-110,W,110,fill=1,stroke=0)
c.setFillColor(white); c.setFont('Helvetica-Bold',26); c.drawString(M,H-68,'Cost Planner: start here')
body=ParagraphStyle('b',fontName='Helvetica',fontSize=11,leading=15.5,textColor=HexColor('#222222'))
small=ParagraphStyle('s',parent=body,fontSize=9.5,leading=13,textColor=HexColor('#444444'))
ital=ParagraphStyle('i',parent=small,fontName='Helvetica-Oblique',fontSize=9,leading=12.5)
def para(txt,st,x,y,w):
    p=Paragraph(txt,st); _,h=p.wrap(w,1000); p.drawOn(c,x,y-h); return y-h
y=H-150
y=para('Plan the cost of a new build, an addition or a renovation in South African rand, room by room and job by job.',body,M,y,W-2*M)-22
steps=[('Open the app','Tap the <b>"Open your app"</b> button on your download page, or go to <b>cost-planner.jesse-qpe.workers.dev</b>. Sign in with the <b>email you bought with</b> and your <b>licence key</b> (it is on your download page and in your receipt email). You do this once per phone or computer; internet is needed that first time.'),
('Put it on your phone','Android: tap Install, or open the browser menu and choose Install app or Add to Home screen. iPhone: tap Share, then Add to Home Screen.'),
('Make it yours','Open Settings &gt; Your branding. Type your app name and business name, upload your logo and pick your colour, then tap Save branding. Do this before you add the app to your home screen, so the icon and name are yours. Printed estimates then show your business name and contact line.'),
('Two devices, your account','Your purchase works on 2 devices (for example your phone and your computer). New phone? Tap <b>Account</b> in the app to sign out an old device, or sign in on the new one and choose which device to sign out. You can also change your sign-in email under Account.'),
('Prefer Excel?','Open the Excel worksheets in Excel or Google Sheets and fill in the yellow cells.')]
for i,(t,d) in enumerate(steps,1):
    c.setFillColor(G); c.circle(M+11,y-8,11,fill=1,stroke=0)
    c.setFillColor(white); c.setFont('Helvetica-Bold',12); c.drawCentredString(M+11,y-12,str(i))
    c.setFillColor(black); c.setFont('Helvetica-Bold',13); c.drawString(M+34,y-13,t)
    y=para(d,body,M+34,y-20,W-2*M-34)-20
y=para('Your projects and branding are saved on your own device. Only your sign-in is checked online.',small,M,y-4,W-2*M)-14
para('<b>Important:</b> this planner gives an estimate only. It is not a quote, a valuation or a bill of quantities. Rates are average South African market rates and change over time; you can edit them under Settings &gt; Rates. Always get written quotes and municipal approval before you build. The makers of this planner accept no liability for decisions made using it. Licence: for your own use and your own business; not for resale. Need help? Reply to your receipt email.',ital,M,y,W-2*M)
c.save()
