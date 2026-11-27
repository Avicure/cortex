Phone -> server: {type:"pair",code,label} | {type:"hello",deviceId,secret} | {type:"result",id,ok,data|error} | {type:"log",level,msg}
Server -> phone: {type:"command",id,action,argsRaw,exp,sig} | {type:"ready",killed} | {type:"kill"}
sig = HMAC-SHA256(deviceSecret, "id|action|argsRaw|exp"), hex. Actions: open_app, snapshot, click, type, submit_search, scroll, back, home.
Snapshot node: {i,p,t,d,id,c,e,b}
