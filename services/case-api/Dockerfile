FROM mcr.microsoft.com/dotnet/sdk:10.0.401@sha256:35d40304542c8689331f8cab17c65926cdf48fe711e289321d71924b230a7d29 AS build
WORKDIR /src
COPY src/Aliss.CaseApi/Aliss.CaseApi.fsproj src/Aliss.CaseApi/
RUN dotnet restore src/Aliss.CaseApi/Aliss.CaseApi.fsproj
COPY src/Aliss.CaseApi src/Aliss.CaseApi
RUN dotnet publish src/Aliss.CaseApi/Aliss.CaseApi.fsproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0.12@sha256:2d584d8147faddb0d678c5748d47953e5b8e18621ed4fb7049a91381d9d7746f
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENTRYPOINT ["dotnet","Aliss.CaseApi.dll"]
