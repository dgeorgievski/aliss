FROM mcr.microsoft.com/dotnet/sdk:10.0.7 AS build
WORKDIR /src
COPY Aliss.sln ./
COPY src/Aliss.CaseApi/Aliss.CaseApi.fsproj src/Aliss.CaseApi/
RUN dotnet restore src/Aliss.CaseApi/Aliss.CaseApi.fsproj
COPY src/Aliss.CaseApi src/Aliss.CaseApi
RUN dotnet publish src/Aliss.CaseApi/Aliss.CaseApi.fsproj -c Release -o /app --no-restore
FROM mcr.microsoft.com/dotnet/aspnet:10.0.7
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENTRYPOINT ["dotnet","Aliss.CaseApi.dll"]
