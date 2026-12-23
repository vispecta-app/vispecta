# Schema validation (#341), run in the Python worker: ifcopenshell.validate on the IFC file as it was
# read (so syntax errors and broken references are caught too), optionally with the EXPRESS rules.
# Findings are sorted into categories here and listed per rule, at most _CAP instances each (all are
# counted). Each instance also names the nearest IfcProduct that uses it, so the viewer can select it.
import gc
import json
import re
import time
import ifcopenshell
import ifcopenshell.validate as _V

_CAP = 500
_BOUND_RE = re.compile(r"<(?:list|set|array|bag) \[(\d+):(\d+|\?)\]")
_LINE_RE = re.compile(r"\s*#(\d+)\s*=\s*(\w+)")


def _category(s, inst):
    typ, msg, attr = s.get("type"), s.get("message") or "", s.get("attribute")
    if typ == "entity_rule":
        return "where", str(attr)
    if typ == "global_rule":
        return "global", str(attr)
    if msg.startswith("Instance reference") and "not found" in msg:
        return "ref", None
    if "IfcRoot.UR1" in msg:
        return "guidDup", None
    if "IfcGloballyUniqueId" in msg:
        return "guid", None
    if "IfcApplication.UR" in msg:
        return "app", None
    if "is abstract" in msg:
        return "abstract", None
    if msg.startswith("Attribute not optional"):
        return "required", attr
    if "erived in subtype" in msg:
        return "derived", attr
    if msg.startswith("With inverse"):
        return "inverse", attr
    if msg.startswith("With attribute"):
        name = f"{inst.is_a()}.{attr}" if isinstance(inst, ifcopenshell.entity_instance) and attr else attr
        b = _BOUND_RE.search(msg)
        if b and isinstance(inst, ifcopenshell.entity_instance) and attr:
            try:
                v = getattr(inst, attr)
                lo, hi = int(b.group(1)), b.group(2)
                if isinstance(v, tuple) and (len(v) < lo or (hi != "?" and len(v) > int(hi))):
                    return "count", name
            except Exception:
                pass
        return "type", name
    if "enumeration literal" in msg:
        return "type", None
    if "has invalid type" in msg:
        return "header", None
    if typ == "schema" and isinstance(inst, str) and inst.startswith("#"):
        return "syntax", None
    return "other", None


def _owner(f, inst, cache):
    """The nearest IfcProduct that uses an instance (itself when it is one), or None."""
    if not isinstance(inst, ifcopenshell.entity_instance):
        return None
    key = inst.id()
    if key in cache:
        return cache[key]
    seen, queue, found = {key}, [inst], None
    while queue and len(seen) < 300 and found is None:
        nxt = []
        for x in queue:
            try:
                if x.is_a("IfcProduct"):
                    found = x
                    break
                near = list(f.get_inverse(x))
                if x.is_a("IfcRelationship"):  # a property set reaches its elements through the relation
                    near += [v for a in x for v in (a if isinstance(a, tuple) else (a,)) if isinstance(v, ifcopenshell.entity_instance)]
            except Exception:
                continue
            for y in near:
                try:
                    i = y.id()
                except Exception:
                    continue
                if i and i not in seen:
                    seen.add(i)
                    nxt.append(y)
        queue = nxt
    cache[key] = found
    return found


def _info(f, inst):
    if isinstance(inst, ifcopenshell.entity_instance):
        d = {"id": 0, "cls": None, "gid": None, "name": None}
        try:
            d["id"], d["cls"] = inst.id(), inst.is_a()
        except Exception:
            pass
        for a, k in (("GlobalId", "gid"), ("Name", "name")):
            try:
                v = getattr(inst, a, None)
                d[k] = v if isinstance(v, str) else None
            except Exception:
                pass
        return d
    if isinstance(inst, str):
        m = _LINE_RE.match(inst)
        if m:
            i, cls = int(m.group(1)), m.group(2)
            try:
                cls = f.by_id(i).is_a()
            except Exception:
                pass
            return {"id": i, "cls": cls, "gid": None, "name": None, "line": inst[:300]}
        return {"id": 0, "cls": None, "gid": None, "name": None, "line": inst[:300]}
    return None


class _Log(_V.json_logger):
    """Keeps at most _CAP statements per rule (counts all) and reports progress over the instances."""

    def __init__(self, progress):
        super().__init__()
        self.groups = {}
        self.progress = progress
        self.n = 0
        self.total = 1
        self.phase = "schema"

    def set_state(self, key, value):
        if key == "instance" and value is not None and not isinstance(value, str):
            self.n += 1
            if self.n % 2000 == 0:
                self.progress(self.phase, min(self.n / self.total, 1))
        if key == "type" and value != self.state.get("type") and value in ("entity_rule", "global_rule") and self.phase == "schema":
            self.phase, self.n = "rules", 0
        super().set_state(key, value)

    def log(self, level, message, *args):
        try:
            message = message % args
        except Exception:
            pass
        s = dict(self.state, level=level, message=message)
        inst = s.get("instance")
        cat, rule = _category(s, inst)
        g = self.groups.setdefault((cat, rule), {"cat": cat, "rule": rule, "level": level, "count": 0, "items": []})
        g["count"] += 1
        if len(g["items"]) < _CAP:
            g["items"].append((inst, message))


def schema_check(path, rules=False, progress=lambda phase, frac: None):
    """Validates the IFC file at path. Returns a dict that json.dumps can write."""
    t0 = time.time()
    log = _Log(progress)
    ifcopenshell.get_log()  # clears what was logged before
    ifcopenshell.ifcopenshell_wrapper.set_log_format_json()
    f = ifcopenshell.open(path)
    log.set_state("type", "schema")
    # what the parser logged while reading (syntax errors, references to instances that do not exist)
    _V.log_internal_cpp_errors(f, path, log)
    log.total = max(f.wrapped_data.getMaxId(), 1)  # ids are about as many as instances
    _V.validate(f, log, express_rules=rules)
    # attributes are read lazily: what came up while validating
    _V.log_internal_cpp_errors(f, path, log)
    cache, groups = {}, []
    for g in log.groups.values():
        items = []
        for inst, message in g["items"]:
            d = _info(f, inst) or {"id": 0, "cls": None, "gid": None, "name": None}
            o = None
            if isinstance(inst, str) and d.get("id"):
                try:
                    o = _owner(f, f.by_id(d["id"]), cache)
                except Exception:
                    pass
            else:
                o = _owner(f, inst, cache)
            if o is not None:
                d["el"] = o.id()
                if o.id() != d.get("id"):
                    d["elCls"] = o.is_a()
                    try:
                        d["elGid"] = o.GlobalId
                    except Exception:
                        pass
            d["msg"] = message[:600]
            items.append(d)
        groups.append({"cat": g["cat"], "rule": g["rule"], "level": g["level"], "count": g["count"], "items": items})
    out = {"schema": f.schema_identifier, "maxId": f.wrapped_data.getMaxId(), "rules": bool(rules), "seconds": round(time.time() - t0, 2), "groups": groups}
    del f, cache
    gc.collect()
    return out


def schema_check_json(path, rules=False, progress=lambda phase, frac: None):
    return json.dumps(schema_check(path, rules, progress), default=str)
