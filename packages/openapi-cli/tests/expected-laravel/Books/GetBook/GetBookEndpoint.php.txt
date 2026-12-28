<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetBook;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\SubjectRef;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class GetBookEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.get',
            method: 'GET',
            path: '/books/{book_id}',
            handler: GetBookHandler::class,
            input: GetBookInput::class,
            agent: Agent::read(),
            scopes: ['books:read'],
            paramsSchema: 'books.get.params.json',
            responses: [200 => 'Book.json'],
            subject: new SubjectRef('book', 'book_id'),
        );
    }
}
