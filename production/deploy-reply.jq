def sha: type == "string" and test("^[a-f0-9]{40}$");
def optionalsha: . == null or sha;
def exact($names): type=="object" and (keys==($names|sort));
def health: IN("healthy","starting","unhealthy","missing","unknown","stopped");
def reason: IN("uninitialized","pending","no-previous","incompatible","resources","capacity-config","images","index","postgres","state","media","docker");
def diagnostic:
  exact(["active","previous","pending","services","postgres","media","api","https","site","rollback","reasons","operator"])
  and (.active|optionalsha) and (.previous|optionalsha)
  and (.pending == null or (.pending | exact(["mode","phase","target"]) and (.mode|IN("deploy","rollback")) and (.phase|IN("migrate","switch","restore","repair")) and (.target|sha)))
  and (.services|exact(["db","web","api","caddy"]) and all(.[];health))
  and all(.postgres,.media,.api,.https,.site,.rollback,.operator;type=="boolean")
  and (.reasons|type=="array" and all(.[];reason));
select(length==1) | .[0] |
if env.MODE=="status" then select(diagnostic)
else select(exact(["active","previous","result"]) and (.active|sha) and (.previous|sha) and (.result|IN("committed","recovered","unchanged"))) end
