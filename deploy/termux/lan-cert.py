"""Provision a private HTTPS endpoint for this Termux installation."""
import datetime, ipaddress, os, pathlib, sys
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
os.umask(0o077)
ip=ipaddress.IPv4Address(sys.argv[1])
if not any(ip in ipaddress.ip_network(net) for net in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']):
    raise SystemExit('Endereço inválido')
base=pathlib.Path('data/lan')
base.mkdir(mode=0o700,exist_ok=True)
keyfile=base/'key.pem'
if keyfile.exists():
    key=serialization.load_pem_private_key(keyfile.read_bytes(),password=None)
else:
    key=ec.generate_private_key(ec.SECP256R1())
    keyfile.write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Sentinela Connect')])
now=datetime.datetime.now(datetime.timezone.utc)
cert=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
      .serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=10))
      .not_valid_after(now+datetime.timedelta(days=365))
      .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]),critical=False)
      .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
      .sign(key, hashes.SHA256()))
(base/'cert.pem').write_bytes(cert.public_bytes(serialization.Encoding.PEM))
(base/'address').write_text(str(ip))
print(cert.fingerprint(hashes.SHA256()).hex())
