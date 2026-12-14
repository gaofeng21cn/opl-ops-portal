FROM python:3.12-alpine

WORKDIR /app
COPY opl_ops_portal ./opl_ops_portal
COPY web ./web
COPY config ./config

RUN adduser -D -u 10001 oplportal
USER oplportal

EXPOSE 8080
ENTRYPOINT ["python3", "-m", "opl_ops_portal"]
CMD ["--host", "0.0.0.0", "--port", "8080"]
